use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("8nFTfjMgbtG95ziZy9PNci7NkxeNdUnY6osQtxJMbq5A");

/// Boardman Pools: one-on-one "up or down" bets on any token CoinGecko tracks.
///
/// A player posts a bet: a token, Up or Down, a stake in SOL and a length (15 minutes,
/// 1 hour or 1 day). Anyone can take the other side for the same stake; the bet then closes to everyone
/// else and the clock starts. When the time is up the resolver posts CoinGecko's price at the
/// moment the bet was taken and at the end, and the program pays the winner both stakes less
/// the fee in the same transaction. Same price, or no result within TIMEOUT: both are refunded.
///
/// Safety rules:
/// - A stake can only go to that bet's winner, back to its players, or the fee fixed when the
///   bet was posted (max 5%).
/// - The resolver only posts two prices; it cannot pick the winner or send money anywhere else.
/// - The poster can cancel an untaken bet at any time; untaken bets can't be taken after expiry,
///   and once expired anyone can send the stake back to the poster (never anywhere else).
#[program]
pub mod boardman_pools {
    use super::*;

    pub fn init_config(ctx: Context<InitConfig>, fee_bps: u16, resolver: Pubkey, treasury: Pubkey) -> Result<()> {
        require!(fee_bps <= MAX_FEE_BPS, PoolError::FeeTooHigh);
        let c = &mut ctx.accounts.config;
        c.admin = ctx.accounts.admin.key();
        c.resolver = resolver;
        c.treasury = treasury;
        c.fee_bps = fee_bps;
        c.next_bet_id = 1;
        c.bump = ctx.bumps.config;
        Ok(())
    }

    pub fn set_resolver(ctx: Context<AdminOnly>, resolver: Pubkey) -> Result<()> {
        ctx.accounts.config.resolver = resolver;
        Ok(())
    }

    /// Post a bet that stays open for 24 hours (the original instruction, kept for older clients).
    pub fn create_bet(ctx: Context<CreateBet>, coin_id: String, side: u8, stake: u64, duration: i64) -> Result<()> {
        post(ctx, coin_id, side, stake, duration, OPEN_FOR)
    }

    /// Post a bet and choose how long it stays open for someone to take it: 1 hour, 6 hours,
    /// 24 hours or 3 days. After that nobody can take it and the stake can be refunded.
    pub fn create_bet_v2(ctx: Context<CreateBet>, coin_id: String, side: u8, stake: u64, duration: i64, open_for: i64) -> Result<()> {
        require!(open_for == 3_600 || open_for == 21_600 || open_for == 86_400 || open_for == 259_200, PoolError::BadExpiry);
        post(ctx, coin_id, side, stake, duration, open_for)
    }

    /// An untaken bet past its expiry: anyone (the scheduled job) can send the stake back to the
    /// poster. The money can only go to the poster.
    pub fn refund_expired(ctx: Context<RefundExpired>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let b = &mut ctx.accounts.bet;
        require!(b.status == STATUS_OPEN, PoolError::NotOpen);
        require!(now >= b.expires_ts, PoolError::NotExpired);
        b.status = STATUS_CANCELLED;
        let stake = b.stake;
        move_lamports(&b.to_account_info(), &ctx.accounts.creator.to_account_info(), stake)?;
        emit!(BetCancelled { bet: b.key() });
        Ok(())
    }

    pub fn take_bet(ctx: Context<TakeBet>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let b = &mut ctx.accounts.bet;
        require!(b.status == STATUS_OPEN, PoolError::NotOpen);
        require!(now < b.expires_ts, PoolError::Expired);
        require!(ctx.accounts.taker.key() != b.creator, PoolError::OwnBet);

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer { from: ctx.accounts.taker.to_account_info(), to: b.to_account_info() },
            ),
            b.stake,
        )?;
        b.taker = ctx.accounts.taker.key();
        b.match_ts = now;
        b.end_ts = now + b.duration;
        b.status = STATUS_LIVE;
        emit!(BetTaken { bet: b.key(), taker: b.taker, match_ts: now, end_ts: b.end_ts });
        Ok(())
    }

    pub fn cancel_bet(ctx: Context<CancelBet>) -> Result<()> {
        let b = &mut ctx.accounts.bet;
        require!(b.status == STATUS_OPEN, PoolError::NotOpen);
        b.status = STATUS_CANCELLED;
        let stake = b.stake;
        move_lamports(&b.to_account_info(), &ctx.accounts.creator.to_account_info(), stake)?;
        emit!(BetCancelled { bet: b.key() });
        Ok(())
    }

    /// Prices are CoinGecko USD prices scaled by 1e12 (enough for tiny memecoin prices).
    /// Pays the winner in the same transaction.
    pub fn settle(ctx: Context<Settle>, start_price: u64, end_price: u64) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let b = &mut ctx.accounts.bet;
        require!(b.status == STATUS_LIVE, PoolError::NotLive);
        require!(now >= b.end_ts, PoolError::TooEarly);
        require!(now <= b.end_ts + TIMEOUT, PoolError::TooLate);
        require!(start_price > 0 && end_price > 0, PoolError::BadPrice);

        b.start_price = start_price;
        b.end_price = end_price;
        b.outcome = if start_price == end_price {
            OUTCOME_VOID
        } else if end_price > start_price {
            OUTCOME_UP
        } else {
            OUTCOME_DOWN
        };
        b.status = STATUS_SETTLED;

        let bet_info = b.to_account_info();
        if b.outcome == OUTCOME_VOID {
            move_lamports(&bet_info, &ctx.accounts.creator.to_account_info(), b.stake)?;
            move_lamports(&bet_info, &ctx.accounts.taker.to_account_info(), b.stake)?;
            emit!(BetSettled { bet: b.key(), outcome: b.outcome, winner: Pubkey::default(), payout: 0, fee: 0, start_price, end_price });
            return Ok(());
        }
        let pot = (b.stake as u128) * 2;
        let fee = (pot * (b.fee_bps as u128) / 10_000) as u64;
        let payout = pot as u64 - fee;
        let creator_wins = b.outcome == b.creator_side;
        let winner = if creator_wins { ctx.accounts.creator.to_account_info() } else { ctx.accounts.taker.to_account_info() };
        move_lamports(&bet_info, &winner, payout)?;
        if fee > 0 {
            move_lamports(&bet_info, &ctx.accounts.treasury.to_account_info(), fee)?;
        }
        emit!(BetSettled { bet: b.key(), outcome: b.outcome, winner: winner.key(), payout, fee, start_price, end_price });
        Ok(())
    }

    /// No result within TIMEOUT: anyone can return both stakes.
    pub fn refund_timeout(ctx: Context<Refund>) -> Result<()> {
        let now = Clock::get()?.unix_timestamp;
        let b = &mut ctx.accounts.bet;
        require!(b.status == STATUS_LIVE, PoolError::NotLive);
        require!(now > b.end_ts + TIMEOUT, PoolError::TooEarly);
        b.status = STATUS_SETTLED;
        b.outcome = OUTCOME_VOID;
        let stake = b.stake;
        let bet_info = b.to_account_info();
        move_lamports(&bet_info, &ctx.accounts.creator.to_account_info(), stake)?;
        move_lamports(&bet_info, &ctx.accounts.taker.to_account_info(), stake)?;
        Ok(())
    }
}

/// Shared by create_bet and create_bet_v2.
fn post(ctx: Context<CreateBet>, coin_id: String, side: u8, stake: u64, duration: i64, open_for: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(!coin_id.is_empty() && coin_id.len() <= MAX_COIN_ID, PoolError::BadCoin);
    require!(side == SIDE_UP || side == SIDE_DOWN, PoolError::BadSide);
    require!(duration == 900 || duration == 3600 || duration == 86_400, PoolError::BadTimes);
    require!(stake >= MIN_STAKE, PoolError::StakeTooSmall);
    require!(stake <= MAX_STAKE, PoolError::StakeTooLarge);

    let config = &mut ctx.accounts.config;
    let b = &mut ctx.accounts.bet;
    b.id = config.next_bet_id;
    b.creator = ctx.accounts.creator.key();
    b.taker = Pubkey::default();
    b.coin_id = coin_id;
    b.creator_side = side;
    b.stake = stake;
    b.duration = duration;
    b.fee_bps = config.fee_bps;
    b.created_ts = now;
    b.expires_ts = now + open_for;
    b.match_ts = 0;
    b.end_ts = 0;
    b.status = STATUS_OPEN;
    b.outcome = OUTCOME_NONE;
    b.start_price = 0;
    b.end_price = 0;
    b.bump = ctx.bumps.bet;
    config.next_bet_id += 1;

    system_program::transfer(
        CpiContext::new(
            ctx.accounts.system_program.to_account_info(),
            system_program::Transfer { from: ctx.accounts.creator.to_account_info(), to: b.to_account_info() },
        ),
        stake,
    )?;
    emit!(BetPosted { bet: b.key(), id: b.id, creator: b.creator, coin_id: b.coin_id.clone(), side, stake, duration });
    Ok(())
}

/// Move lamports out of a program-owned bet account, never below its rent-exempt floor.
fn move_lamports(from: &AccountInfo, to: &AccountInfo, amount: u64) -> Result<()> {
    let floor = Rent::get()?.minimum_balance(from.data_len());
    require!(from.lamports().saturating_sub(floor) >= amount, PoolError::Insolvent);
    **from.try_borrow_mut_lamports()? -= amount;
    **to.try_borrow_mut_lamports()? += amount;
    Ok(())
}

// ---------------------------------------------------------------- constants

pub const MAX_FEE_BPS: u16 = 500;
pub const MAX_COIN_ID: usize = 80;
pub const MIN_STAKE: u64 = 10_000_000; // 0.01 SOL
pub const MAX_STAKE: u64 = 2_000_000_000; // 2 SOL
pub const OPEN_FOR: i64 = 86_400; // an untaken bet can be taken for 24 hours
pub const TIMEOUT: i64 = 3 * 86_400;

pub const STATUS_OPEN: u8 = 1;
pub const STATUS_LIVE: u8 = 2;
pub const STATUS_SETTLED: u8 = 3;
pub const STATUS_CANCELLED: u8 = 4;
pub const SIDE_UP: u8 = 1;
pub const SIDE_DOWN: u8 = 2;
pub const OUTCOME_NONE: u8 = 0;
pub const OUTCOME_UP: u8 = 1;
pub const OUTCOME_DOWN: u8 = 2;
pub const OUTCOME_VOID: u8 = 3;

// ---------------------------------------------------------------- accounts

#[account]
pub struct Config {
    pub admin: Pubkey,
    pub resolver: Pubkey,
    pub treasury: Pubkey,
    pub fee_bps: u16,
    pub next_bet_id: u64,
    pub bump: u8,
}
impl Config {
    pub const LEN: usize = 8 + 32 * 3 + 2 + 8 + 1;
}

#[account]
pub struct Bet {
    pub id: u64,
    pub creator: Pubkey,
    pub taker: Pubkey,
    pub coin_id: String,
    pub creator_side: u8,
    pub stake: u64,
    pub duration: i64,
    pub fee_bps: u16,
    pub created_ts: i64,
    pub expires_ts: i64,
    pub match_ts: i64,
    pub end_ts: i64,
    pub status: u8,
    pub outcome: u8,
    pub start_price: u64,
    pub end_price: u64,
    pub bump: u8,
}
impl Bet {
    pub const LEN: usize = 8 + 8 + 32 + 32 + (4 + MAX_COIN_ID) + 1 + 8 + 8 + 2 + 8 + 8 + 8 + 8 + 1 + 1 + 8 + 8 + 1;
}

#[derive(Accounts)]
pub struct InitConfig<'info> {
    #[account(init, payer = admin, space = Config::LEN, seeds = [b"config"], bump)]
    pub config: Account<'info, Config>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct AdminOnly<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump, has_one = admin)]
    pub config: Account<'info, Config>,
    pub admin: Signer<'info>,
}

#[derive(Accounts)]
pub struct CreateBet<'info> {
    #[account(mut, seeds = [b"config"], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = creator, space = Bet::LEN, seeds = [b"bet", config.next_bet_id.to_le_bytes().as_ref()], bump)]
    pub bet: Account<'info, Bet>,
    #[account(mut)]
    pub creator: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TakeBet<'info> {
    #[account(mut, seeds = [b"bet", bet.id.to_le_bytes().as_ref()], bump = bet.bump)]
    pub bet: Account<'info, Bet>,
    #[account(mut)]
    pub taker: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct CancelBet<'info> {
    #[account(mut, seeds = [b"bet", bet.id.to_le_bytes().as_ref()], bump = bet.bump, has_one = creator)]
    pub bet: Account<'info, Bet>,
    #[account(mut)]
    pub creator: Signer<'info>,
}

#[derive(Accounts)]
pub struct RefundExpired<'info> {
    #[account(mut, seeds = [b"bet", bet.id.to_le_bytes().as_ref()], bump = bet.bump, has_one = creator)]
    pub bet: Account<'info, Bet>,
    /// CHECK: the poster, who gets the stake back; checked by has_one on the bet.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,
    pub payer: Signer<'info>,
}

#[derive(Accounts)]
pub struct Settle<'info> {
    #[account(seeds = [b"config"], bump = config.bump, has_one = resolver, has_one = treasury)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [b"bet", bet.id.to_le_bytes().as_ref()], bump = bet.bump, has_one = creator, has_one = taker)]
    pub bet: Account<'info, Bet>,
    /// CHECK: the poster; checked by has_one on the bet.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,
    /// CHECK: the taker; checked by has_one on the bet.
    #[account(mut)]
    pub taker: UncheckedAccount<'info>,
    /// CHECK: the fee wallet; checked by has_one on the config.
    #[account(mut)]
    pub treasury: UncheckedAccount<'info>,
    pub resolver: Signer<'info>,
}

#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut, seeds = [b"bet", bet.id.to_le_bytes().as_ref()], bump = bet.bump, has_one = creator, has_one = taker)]
    pub bet: Account<'info, Bet>,
    /// CHECK: checked by has_one on the bet.
    #[account(mut)]
    pub creator: UncheckedAccount<'info>,
    /// CHECK: checked by has_one on the bet.
    #[account(mut)]
    pub taker: UncheckedAccount<'info>,
    pub payer: Signer<'info>,
}

// ---------------------------------------------------------------- events and errors

#[event]
pub struct BetPosted {
    pub bet: Pubkey,
    pub id: u64,
    pub creator: Pubkey,
    pub coin_id: String,
    pub side: u8,
    pub stake: u64,
    pub duration: i64,
}
#[event]
pub struct BetTaken {
    pub bet: Pubkey,
    pub taker: Pubkey,
    pub match_ts: i64,
    pub end_ts: i64,
}
#[event]
pub struct BetCancelled {
    pub bet: Pubkey,
}
#[event]
pub struct BetSettled {
    pub bet: Pubkey,
    pub outcome: u8,
    pub winner: Pubkey,
    pub payout: u64,
    pub fee: u64,
    pub start_price: u64,
    pub end_price: u64,
}

#[error_code]
pub enum PoolError {
    #[msg("Fee above 5%")]
    FeeTooHigh,
    #[msg("Token id missing or too long")]
    BadCoin,
    #[msg("Length must be 15 minutes, 1 hour or 1 day")]
    BadTimes,
    #[msg("Pick Up or Down")]
    BadSide,
    #[msg("Stake below 0.01 SOL")]
    StakeTooSmall,
    #[msg("Stake above 2 SOL")]
    StakeTooLarge,
    #[msg("This bet is no longer open")]
    NotOpen,
    #[msg("This bet has expired")]
    Expired,
    #[msg("You can't take your own bet")]
    OwnBet,
    #[msg("This bet isn't running")]
    NotLive,
    #[msg("Time isn't up yet")]
    TooEarly,
    #[msg("Too late to settle; refund instead")]
    TooLate,
    #[msg("Price must be above zero")]
    BadPrice,
    #[msg("Bet balance too low")]
    Insolvent,
    #[msg("Open for must be 1 hour, 6 hours, 24 hours or 3 days")]
    BadExpiry,
    #[msg("This bet hasn't expired yet")]
    NotExpired,
}
