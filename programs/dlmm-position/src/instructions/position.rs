use crate::dlmm_cpi;
use anchor_lang::prelude::*;

// ============================================================================
// Initialize Position
// ============================================================================

#[derive(Accounts)]
pub struct InitializePositionCpi<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,

    #[account(mut)]
    /// CHECK: Position account to be created
    pub position: Signer<'info>,

    /// CHECK: DLMM pool (lb_pair)
    pub lb_pair: UncheckedAccount<'info>,

    /// CHECK: Owner of the position
    pub owner: Signer<'info>,

    pub system_program: Program<'info, System>,

    /// CHECK: Rent sysvar
    pub rent: UncheckedAccount<'info>,

    /// CHECK: DLMM event authority
    pub event_authority: UncheckedAccount<'info>,

    #[account(address = dlmm_cpi::DLMM_PROGRAM_ID)]
    /// CHECK: DLMM program
    pub dlmm_program: UncheckedAccount<'info>,
}

pub fn handle_initialize_position(
    ctx: Context<InitializePositionCpi>,
    lower_bin_id: i32,
    width: i32,
) -> Result<()> {
    dlmm_cpi::initialize_position(
        &ctx.accounts.payer.to_account_info(),
        &ctx.accounts.position.to_account_info(),
        &ctx.accounts.lb_pair.to_account_info(),
        &ctx.accounts.owner.to_account_info(),
        &ctx.accounts.system_program.to_account_info(),
        &ctx.accounts.rent.to_account_info(),
        &ctx.accounts.event_authority.to_account_info(),
        &ctx.accounts.dlmm_program.to_account_info(),
        lower_bin_id,
        width,
    )
}

// ============================================================================
// Add Liquidity (Double-sided)
// ============================================================================

#[derive(Accounts)]
pub struct AddLiquidityCpi<'info> {
    #[account(mut)]
    /// CHECK: Position account
    pub position: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: DLMM pool (lb_pair)
    pub lb_pair: UncheckedAccount<'info>,

    /// CHECK: Bin array bitmap extension (optional - pass None if not needed)
    pub bin_array_bitmap_extension: Option<UncheckedAccount<'info>>,

    #[account(mut)]
    /// CHECK: User's token X account
    pub user_token_x: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: User's token Y account
    pub user_token_y: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Pool's reserve for token X
    pub reserve_x: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Pool's reserve for token Y
    pub reserve_y: UncheckedAccount<'info>,

    /// CHECK: Token X mint
    pub token_x_mint: UncheckedAccount<'info>,

    /// CHECK: Token Y mint
    pub token_y_mint: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Bin array lower
    pub bin_array_lower: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Bin array upper
    pub bin_array_upper: UncheckedAccount<'info>,

    /// CHECK: Sender/owner of the position
    pub sender: Signer<'info>,

    /// CHECK: Token program for token X
    pub token_x_program: UncheckedAccount<'info>,

    /// CHECK: Token program for token Y
    pub token_y_program: UncheckedAccount<'info>,

    /// CHECK: DLMM event authority
    pub event_authority: UncheckedAccount<'info>,

    #[account(address = dlmm_cpi::DLMM_PROGRAM_ID)]
    /// CHECK: DLMM program
    pub dlmm_program: UncheckedAccount<'info>,
}

pub fn handle_add_liquidity<'a, 'b, 'c, 'info>(
    ctx: Context<'a, 'b, 'c, 'info, AddLiquidityCpi<'info>>,
    liquidity_parameter: dlmm_cpi::types::LiquidityParameter,
) -> Result<()> {
    let ext = ctx.accounts.bin_array_bitmap_extension
        .as_ref()
        .map(|a| a.to_account_info());

    dlmm_cpi::add_liquidity(
        &ctx.accounts.position.to_account_info(),
        &ctx.accounts.lb_pair.to_account_info(),
        ext.as_ref(),
        &ctx.accounts.user_token_x.to_account_info(),
        &ctx.accounts.user_token_y.to_account_info(),
        &ctx.accounts.reserve_x.to_account_info(),
        &ctx.accounts.reserve_y.to_account_info(),
        &ctx.accounts.token_x_mint.to_account_info(),
        &ctx.accounts.token_y_mint.to_account_info(),
        &ctx.accounts.bin_array_lower.to_account_info(),
        &ctx.accounts.bin_array_upper.to_account_info(),
        &ctx.accounts.sender.to_account_info(),
        &ctx.accounts.token_x_program.to_account_info(),
        &ctx.accounts.token_y_program.to_account_info(),
        &ctx.accounts.event_authority.to_account_info(),
        &ctx.accounts.dlmm_program.to_account_info(),
        liquidity_parameter,
    )
}

// ============================================================================
// Add Liquidity One Side (Single-sided)
// ============================================================================

#[derive(Accounts)]
pub struct AddLiquidityOneSideCpi<'info> {
    #[account(mut)]
    /// CHECK: Position account
    pub position: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: DLMM pool (lb_pair)
    pub lb_pair: UncheckedAccount<'info>,

    /// CHECK: Bin array bitmap extension (optional - pass None if not needed)
    pub bin_array_bitmap_extension: Option<UncheckedAccount<'info>>,

    #[account(mut)]
    /// CHECK: User's token account (the token being deposited)
    pub user_token: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Pool's reserve for the token
    pub reserve: UncheckedAccount<'info>,

    /// CHECK: Token mint
    pub token_mint: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Bin array lower
    pub bin_array_lower: UncheckedAccount<'info>,

    #[account(mut)]
    /// CHECK: Bin array upper
    pub bin_array_upper: UncheckedAccount<'info>,

    /// CHECK: Sender/owner of the position
    pub sender: Signer<'info>,

    /// CHECK: Token program
    pub token_program: UncheckedAccount<'info>,

    /// CHECK: DLMM event authority
    pub event_authority: UncheckedAccount<'info>,

    #[account(address = dlmm_cpi::DLMM_PROGRAM_ID)]
    /// CHECK: DLMM program
    pub dlmm_program: UncheckedAccount<'info>,
}

pub fn handle_add_liquidity_one_side<'a, 'b, 'c, 'info>(
    ctx: Context<'a, 'b, 'c, 'info, AddLiquidityOneSideCpi<'info>>,
    liquidity_parameter: dlmm_cpi::types::LiquidityOneSideParameter,
) -> Result<()> {
    let ext = ctx.accounts.bin_array_bitmap_extension
        .as_ref()
        .map(|a| a.to_account_info());

    dlmm_cpi::add_liquidity_one_side(
        &ctx.accounts.position.to_account_info(),
        &ctx.accounts.lb_pair.to_account_info(),
        ext.as_ref(),
        &ctx.accounts.user_token.to_account_info(),
        &ctx.accounts.reserve.to_account_info(),
        &ctx.accounts.token_mint.to_account_info(),
        &ctx.accounts.bin_array_lower.to_account_info(),
        &ctx.accounts.bin_array_upper.to_account_info(),
        &ctx.accounts.sender.to_account_info(),
        &ctx.accounts.token_program.to_account_info(),
        &ctx.accounts.event_authority.to_account_info(),
        &ctx.accounts.dlmm_program.to_account_info(),
        liquidity_parameter,
    )
}
