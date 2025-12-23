use anchor_lang::prelude::*;

// Manual CPI module (avoids stack overflow from large IDL types)
mod dlmm_cpi;

mod instructions;
use instructions::*;

declare_id!("7h91AzJbQhDq8tNUo5Uv9AfBHoYwvRKYDzCKoGsQmqwN");

#[program]
pub mod dlmm_position {
    use super::*;

    /// Initialize a new position in a DLMM pool
    pub fn initialize_position(
        ctx: Context<InitializePositionCpi>,
        lower_bin_id: i32,
        width: i32,
    ) -> Result<()> {
        instructions::position::handle_initialize_position(ctx, lower_bin_id, width)
    }

    /// Add double-sided liquidity to a position (both tokens)
    pub fn add_liquidity<'a, 'b, 'c, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, AddLiquidityCpi<'info>>,
        liquidity_parameter: dlmm_cpi::types::LiquidityParameter,
    ) -> Result<()> {
        instructions::position::handle_add_liquidity(ctx, liquidity_parameter)
    }

    /// Add single-sided liquidity to a position (one token only)
    pub fn add_liquidity_one_side<'a, 'b, 'c, 'info>(
        ctx: Context<'a, 'b, 'c, 'info, AddLiquidityOneSideCpi<'info>>,
        liquidity_parameter: dlmm_cpi::types::LiquidityOneSideParameter,
    ) -> Result<()> {
        instructions::position::handle_add_liquidity_one_side(ctx, liquidity_parameter)
    }
}
