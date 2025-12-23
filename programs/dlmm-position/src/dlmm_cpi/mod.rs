use anchor_lang::prelude::*;
use anchor_lang::solana_program::{instruction::Instruction, program::invoke};

// DLMM Program ID
pub const DLMM_PROGRAM_ID: Pubkey = pubkey!("LBUZKhRxPF3XUpBCjp4YzTKgLccjZhTSDM9YuVaPwxo");

pub mod types {
    use super::*;

    #[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
    pub struct BinLiquidityDistribution {
        pub bin_id: i32,
        pub distribution_x: u16,
        pub distribution_y: u16,
    }

    #[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
    pub struct BinLiquidityDistributionByWeight {
        pub bin_id: i32,
        pub weight: u16,
    }

    #[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
    pub struct LiquidityParameter {
        pub amount_x: u64,
        pub amount_y: u64,
        pub bin_liquidity_dist: Vec<BinLiquidityDistribution>,
    }

    #[derive(AnchorSerialize, AnchorDeserialize, Clone, Debug)]
    pub struct LiquidityOneSideParameter {
        pub amount: u64,
        pub active_id: i32,
        pub max_active_bin_slippage: i32,
        pub bin_liquidity_dist: Vec<BinLiquidityDistributionByWeight>,
    }
}

// Instruction discriminators (from DLMM IDL)
const INITIALIZE_POSITION_DISCRIMINATOR: [u8; 8] = [219, 192, 234, 71, 190, 191, 102, 80];
const ADD_LIQUIDITY_DISCRIMINATOR: [u8; 8] = [181, 157, 89, 67, 143, 182, 52, 72];
const ADD_LIQUIDITY_ONE_SIDE_DISCRIMINATOR: [u8; 8] = [94, 155, 103, 151, 70, 95, 220, 165];

pub fn initialize_position<'info>(
    payer: &AccountInfo<'info>,
    position: &AccountInfo<'info>,
    lb_pair: &AccountInfo<'info>,
    owner: &AccountInfo<'info>,
    system_program: &AccountInfo<'info>,
    rent: &AccountInfo<'info>,
    event_authority: &AccountInfo<'info>,
    dlmm_program: &AccountInfo<'info>,
    lower_bin_id: i32,
    width: i32,
) -> Result<()> {
    let mut data = INITIALIZE_POSITION_DISCRIMINATOR.to_vec();
    data.extend_from_slice(&lower_bin_id.to_le_bytes());
    data.extend_from_slice(&width.to_le_bytes());

    let accounts = vec![
        AccountMeta::new(*payer.key, true),
        AccountMeta::new(*position.key, true),
        AccountMeta::new_readonly(*lb_pair.key, false),
        AccountMeta::new_readonly(*owner.key, true),
        AccountMeta::new_readonly(*system_program.key, false),
        AccountMeta::new_readonly(*rent.key, false),
        AccountMeta::new_readonly(*event_authority.key, false),
        AccountMeta::new_readonly(*dlmm_program.key, false),
    ];

    let ix = Instruction {
        program_id: DLMM_PROGRAM_ID,
        accounts,
        data,
    };

    invoke(
        &ix,
        &[
            payer.clone(),
            position.clone(),
            lb_pair.clone(),
            owner.clone(),
            system_program.clone(),
            rent.clone(),
            event_authority.clone(),
            dlmm_program.clone(),
        ],
    )?;
    Ok(())
}

pub fn add_liquidity<'info>(
    position: &AccountInfo<'info>,
    lb_pair: &AccountInfo<'info>,
    bin_array_bitmap_extension: Option<&AccountInfo<'info>>,
    user_token_x: &AccountInfo<'info>,
    user_token_y: &AccountInfo<'info>,
    reserve_x: &AccountInfo<'info>,
    reserve_y: &AccountInfo<'info>,
    token_x_mint: &AccountInfo<'info>,
    token_y_mint: &AccountInfo<'info>,
    bin_array_lower: &AccountInfo<'info>,
    bin_array_upper: &AccountInfo<'info>,
    sender: &AccountInfo<'info>,
    token_x_program: &AccountInfo<'info>,
    token_y_program: &AccountInfo<'info>,
    event_authority: &AccountInfo<'info>,
    dlmm_program: &AccountInfo<'info>,
    liquidity_parameter: types::LiquidityParameter,
) -> Result<()> {
    let mut data = ADD_LIQUIDITY_DISCRIMINATOR.to_vec();
    data.extend_from_slice(&liquidity_parameter.try_to_vec()?);

    let mut accounts = vec![
        AccountMeta::new(*position.key, false),
        AccountMeta::new(*lb_pair.key, false),
    ];

    // Handle optional bin_array_bitmap_extension
    if let Some(ext) = bin_array_bitmap_extension {
        accounts.push(AccountMeta::new(*ext.key, false));
    } else {
        accounts.push(AccountMeta::new_readonly(DLMM_PROGRAM_ID, false));
    }

    accounts.extend_from_slice(&[
        AccountMeta::new(*user_token_x.key, false),
        AccountMeta::new(*user_token_y.key, false),
        AccountMeta::new(*reserve_x.key, false),
        AccountMeta::new(*reserve_y.key, false),
        AccountMeta::new_readonly(*token_x_mint.key, false),
        AccountMeta::new_readonly(*token_y_mint.key, false),
        AccountMeta::new(*bin_array_lower.key, false),
        AccountMeta::new(*bin_array_upper.key, false),
        AccountMeta::new_readonly(*sender.key, true),
        AccountMeta::new_readonly(*token_x_program.key, false),
        AccountMeta::new_readonly(*token_y_program.key, false),
        AccountMeta::new_readonly(*event_authority.key, false),
        AccountMeta::new_readonly(*dlmm_program.key, false),
    ]);

    let ix = Instruction {
        program_id: DLMM_PROGRAM_ID,
        accounts,
        data,
    };

    let mut account_infos = vec![
        position.clone(),
        lb_pair.clone(),
    ];

    if let Some(ext) = bin_array_bitmap_extension {
        account_infos.push(ext.clone());
    }

    account_infos.extend_from_slice(&[
        user_token_x.clone(),
        user_token_y.clone(),
        reserve_x.clone(),
        reserve_y.clone(),
        token_x_mint.clone(),
        token_y_mint.clone(),
        bin_array_lower.clone(),
        bin_array_upper.clone(),
        sender.clone(),
        token_x_program.clone(),
        token_y_program.clone(),
        event_authority.clone(),
        dlmm_program.clone(),
    ]);

    invoke(&ix, &account_infos)?;
    Ok(())
}

pub fn add_liquidity_one_side<'info>(
    position: &AccountInfo<'info>,
    lb_pair: &AccountInfo<'info>,
    bin_array_bitmap_extension: Option<&AccountInfo<'info>>,
    user_token: &AccountInfo<'info>,
    reserve: &AccountInfo<'info>,
    token_mint: &AccountInfo<'info>,
    bin_array_lower: &AccountInfo<'info>,
    bin_array_upper: &AccountInfo<'info>,
    sender: &AccountInfo<'info>,
    token_program: &AccountInfo<'info>,
    event_authority: &AccountInfo<'info>,
    dlmm_program: &AccountInfo<'info>,
    liquidity_parameter: types::LiquidityOneSideParameter,
) -> Result<()> {
    let mut data = ADD_LIQUIDITY_ONE_SIDE_DISCRIMINATOR.to_vec();
    data.extend_from_slice(&liquidity_parameter.try_to_vec()?);

    let mut accounts = vec![
        AccountMeta::new(*position.key, false),
        AccountMeta::new(*lb_pair.key, false),
    ];

    if let Some(ext) = bin_array_bitmap_extension {
        accounts.push(AccountMeta::new(*ext.key, false));
    } else {
        accounts.push(AccountMeta::new_readonly(DLMM_PROGRAM_ID, false));
    }

    accounts.extend_from_slice(&[
        AccountMeta::new(*user_token.key, false),
        AccountMeta::new(*reserve.key, false),
        AccountMeta::new_readonly(*token_mint.key, false),
        AccountMeta::new(*bin_array_lower.key, false),
        AccountMeta::new(*bin_array_upper.key, false),
        AccountMeta::new_readonly(*sender.key, true),
        AccountMeta::new_readonly(*token_program.key, false),
        AccountMeta::new_readonly(*event_authority.key, false),
        AccountMeta::new_readonly(*dlmm_program.key, false),
    ]);

    let ix = Instruction {
        program_id: DLMM_PROGRAM_ID,
        accounts,
        data,
    };

    let mut account_infos = vec![
        position.clone(),
        lb_pair.clone(),
    ];

    if let Some(ext) = bin_array_bitmap_extension {
        account_infos.push(ext.clone());
    }

    account_infos.extend_from_slice(&[
        user_token.clone(),
        reserve.clone(),
        token_mint.clone(),
        bin_array_lower.clone(),
        bin_array_upper.clone(),
        sender.clone(),
        token_program.clone(),
        event_authority.clone(),
        dlmm_program.clone(),
    ]);

    invoke(&ix, &account_infos)?;
    Ok(())
}
