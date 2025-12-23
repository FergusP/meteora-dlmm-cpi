import "dotenv/config";
import {
  createSolanaClient,
  signTransactionMessageWithSigners,
  getSignatureFromTransaction,
  getExplorerLink,
  address,
  createTransaction,
  type IInstruction,
  type Address,
  type TransactionSigner,
  getAddressEncoder,
  getAddressDecoder,
  getProgramDerivedAddress,
} from "gill";
import { loadKeypairSignerFromFile } from "gill/node";
import {
  DLMM_POSITION_PROGRAM,
  DLMM_PROGRAM,
  TOKEN_PROGRAM,
  SYSTEM_PROGRAM,
} from "./constants.js";

// Instruction discriminators from DLMM IDL
const ADD_LIQUIDITY_DISCRIMINATOR = new Uint8Array([181, 157, 89, 67, 143, 182, 52, 72]);
const INIT_BIN_ARRAY_DISCRIMINATOR = new Uint8Array([35, 86, 19, 185, 78, 212, 75, 211]);

// DLMM Event Authority
const EVENT_AUTHORITY = address("D1ZN9Wj1fRSUQfCjhvnu1hqDMT7hzjzBBpi12nVniYD6");

// BIN_ARRAY_SEED
const BIN_ARRAY_SEED = Buffer.from("bin_array");

interface LbPairData {
  tokenXMint: Address;
  tokenYMint: Address;
  reserveX: Address;
  reserveY: Address;
  activeId: number;
  binStep: number;
}

interface BinLiquidityDistribution {
  binId: number;
  distributionX: number;
  distributionY: number;
}

interface LiquidityParameter {
  amountX: bigint;
  amountY: bigint;
  binLiquidityDist: BinLiquidityDistribution[];
}

// Parse LbPair account data (bytemuck serialized)
function parseLbPairData(data: Uint8Array): LbPairData {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);

  // Skip discriminator (8 bytes) + StaticParameters (32 bytes) + VariableParameters (32 bytes)
  // + bump_seed (1) + bin_step_seed (2) + pair_type (1) = 76 bytes offset for active_id
  // Actually, let's find the correct offsets from the struct layout

  // LbPair layout (after 8 byte discriminator):
  // parameters: StaticParameters (32 bytes)
  // v_parameters: VariableParameters (32 bytes)
  // bump_seed: [u8; 1] (1 byte)
  // bin_step_seed: [u8; 2] (2 bytes)
  // pair_type: u8 (1 byte)
  // active_id: i32 (4 bytes)
  // bin_step: u16 (2 bytes)
  // status: u8 (1 byte)
  // require_base_factor_seed: u8 (1 byte)
  // base_factor_seed: [u8; 2] (2 bytes)
  // activation_type: u8 (1 byte)
  // padding0: u8 (1 byte)
  // token_x_mint: Pubkey (32 bytes)
  // token_y_mint: Pubkey (32 bytes)
  // reserve_x: Pubkey (32 bytes)
  // reserve_y: Pubkey (32 bytes)

  const offset = 8; // Skip discriminator
  const staticParamsSize = 32;
  const varParamsSize = 32;

  const activeIdOffset = offset + staticParamsSize + varParamsSize + 1 + 2 + 1;
  const binStepOffset = activeIdOffset + 4;
  const tokenXMintOffset = activeIdOffset + 4 + 2 + 1 + 1 + 2 + 1 + 1;
  const tokenYMintOffset = tokenXMintOffset + 32;
  const reserveXOffset = tokenYMintOffset + 32;
  const reserveYOffset = reserveXOffset + 32;

  const activeId = view.getInt32(activeIdOffset, true);
  const binStep = view.getUint16(binStepOffset, true);

  const decoder = getAddressDecoder();
  const tokenXMint = decoder.decode(data.slice(tokenXMintOffset, tokenXMintOffset + 32));
  const tokenYMint = decoder.decode(data.slice(tokenYMintOffset, tokenYMintOffset + 32));
  const reserveX = decoder.decode(data.slice(reserveXOffset, reserveXOffset + 32));
  const reserveY = decoder.decode(data.slice(reserveYOffset, reserveYOffset + 32));

  return { tokenXMint, tokenYMint, reserveX, reserveY, activeId, binStep };
}

// Derive bin array PDA
async function deriveBinArray(lbPair: Address, binArrayIndex: bigint): Promise<Address> {
  const indexBuffer = Buffer.alloc(8);
  const view = new DataView(indexBuffer.buffer);
  view.setBigInt64(0, binArrayIndex, true);

  const encoder = getAddressEncoder();
  const lbPairBytes = encoder.encode(lbPair);

  const [pda] = await getProgramDerivedAddress({
    programAddress: DLMM_PROGRAM,
    seeds: [BIN_ARRAY_SEED, lbPairBytes, indexBuffer],
  });
  return pda;
}

// Get bin array index from bin ID
function binIdToBinArrayIndex(binId: number): bigint {
  const MAX_BIN_PER_ARRAY = 70;
  // Integer division that rounds toward negative infinity
  const index = Math.floor(binId / MAX_BIN_PER_ARRAY);
  return BigInt(index);
}

// Derive ATA
async function deriveAta(mint: Address, owner: Address): Promise<Address> {
  const encoder = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({
    programAddress: address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
    seeds: [
      encoder.encode(owner),
      encoder.encode(TOKEN_PROGRAM),
      encoder.encode(mint),
    ],
  });
  return ata;
}

// Serialize LiquidityParameter
function serializeLiquidityParameter(param: LiquidityParameter): Uint8Array {
  // amount_x: u64 (8 bytes)
  // amount_y: u64 (8 bytes)
  // bin_liquidity_dist: Vec<BinLiquidityDistribution>
  //   - length: u32 (4 bytes)
  //   - each item: bin_id (i32) + distribution_x (u16) + distribution_y (u16) = 8 bytes

  const vecLen = param.binLiquidityDist.length;
  const size = 8 + 8 + 4 + (vecLen * 8);
  const buffer = new Uint8Array(size);
  const view = new DataView(buffer.buffer);

  view.setBigUint64(0, param.amountX, true);
  view.setBigUint64(8, param.amountY, true);
  view.setUint32(16, vecLen, true);

  let offset = 20;
  for (const dist of param.binLiquidityDist) {
    view.setInt32(offset, dist.binId, true);
    view.setUint16(offset + 4, dist.distributionX, true);
    view.setUint16(offset + 6, dist.distributionY, true);
    offset += 8;
  }

  return buffer;
}

// Build initialize_bin_array instruction (direct to DLMM program)
function buildInitBinArrayInstruction(
  funder: TransactionSigner,
  lbPair: Address,
  binArray: Address,
  index: bigint
): IInstruction {
  const data = new Uint8Array(INIT_BIN_ARRAY_DISCRIMINATOR.length + 8);
  data.set(INIT_BIN_ARRAY_DISCRIMINATOR, 0);
  const view = new DataView(data.buffer);
  view.setBigInt64(8, index, true);

  return {
    programAddress: DLMM_PROGRAM,
    accounts: [
      { address: lbPair, role: 0 },                           // lb_pair (readonly)
      { address: binArray, role: 1 },                         // bin_array (writable)
      { address: funder.address, role: 3, signer: funder },   // funder (signer + writable)
      { address: SYSTEM_PROGRAM, role: 0 },                   // system_program
    ],
    data,
  };
}

function buildAddLiquidityInstruction(
  sender: TransactionSigner,
  position: Address,
  lbPair: Address,
  userTokenX: Address,
  userTokenY: Address,
  reserveX: Address,
  reserveY: Address,
  tokenXMint: Address,
  tokenYMint: Address,
  binArrayLower: Address,
  binArrayUpper: Address,
  liquidityParameter: LiquidityParameter
): IInstruction {
  const paramData = serializeLiquidityParameter(liquidityParameter);
  const data = new Uint8Array(ADD_LIQUIDITY_DISCRIMINATOR.length + paramData.length);
  data.set(ADD_LIQUIDITY_DISCRIMINATOR, 0);
  data.set(paramData, ADD_LIQUIDITY_DISCRIMINATOR.length);

  return {
    programAddress: DLMM_POSITION_PROGRAM,
    accounts: [
      { address: position, role: 1 },                    // position (writable)
      { address: lbPair, role: 1 },                      // lb_pair (writable)
      { address: DLMM_POSITION_PROGRAM, role: 0 },       // bin_array_bitmap_extension = None (program ID marker)
      { address: userTokenX, role: 1 },                  // user_token_x (writable)
      { address: userTokenY, role: 1 },                  // user_token_y (writable)
      { address: reserveX, role: 1 },                    // reserve_x (writable)
      { address: reserveY, role: 1 },                    // reserve_y (writable)
      { address: tokenXMint, role: 0 },                  // token_x_mint (readonly)
      { address: tokenYMint, role: 0 },                  // token_y_mint (readonly)
      { address: binArrayLower, role: 1 },               // bin_array_lower (writable)
      { address: binArrayUpper, role: 1 },               // bin_array_upper (writable)
      { address: sender.address, role: 2, signer: sender }, // sender (signer)
      { address: TOKEN_PROGRAM, role: 0 },               // token_x_program
      { address: TOKEN_PROGRAM, role: 0 },               // token_y_program
      { address: EVENT_AUTHORITY, role: 0 },             // event_authority
      { address: DLMM_PROGRAM, role: 0 },                // dlmm_program
    ],
    data,
  };
}

async function main() {
  console.log("=== Add Liquidity to DLMM Position via CPI ===\n");

  const walletPath = process.env.WALLET_PATH!;
  const rpcUrl = process.env.RPC_URL!;
  const positionAddress = process.env.POSITION_ADDRESS!;

  const signer = await loadKeypairSignerFromFile(walletPath);
  console.log(`Wallet: ${signer.address}`);

  const { rpc, sendAndConfirmTransaction } = createSolanaClient({
    urlOrMoniker: rpcUrl,
  });

  const DLMM_POOL = address(process.env.DLMM_POOL!);
  const position = address(positionAddress);
  console.log(`Position: ${position}`);
  console.log(`Pool: ${DLMM_POOL}`);

  // Fetch pool data
  console.log("\nFetching pool data...");
  const poolAccount = await rpc.getAccountInfo(DLMM_POOL, { encoding: "base64" }).send();
  if (!poolAccount.value) {
    throw new Error("Pool account not found");
  }

  const poolData = Buffer.from(poolAccount.value.data[0], "base64");
  const lbPair = parseLbPairData(new Uint8Array(poolData));

  console.log(`  Token X: ${lbPair.tokenXMint}`);
  console.log(`  Token Y: ${lbPair.tokenYMint}`);
  console.log(`  Active Bin: ${lbPair.activeId}`);
  console.log(`  Bin Step: ${lbPair.binStep}`);

  // Derive user token accounts (ATAs)
  const userTokenX = await deriveAta(lbPair.tokenXMint, signer.address);
  const userTokenY = await deriveAta(lbPair.tokenYMint, signer.address);
  console.log(`  User Token X ATA: ${userTokenX}`);
  console.log(`  User Token Y ATA: ${userTokenY}`);

  // Position bins: spans two bin arrays to avoid CPI borrow conflict
  // New position: lower=2935, width=10, so bins 2935 to 2944
  // Array 41 covers 2870-2939, Array 42 covers 2940-3009
  const MAX_BIN_PER_ARRAY = 70;
  const currentArrayIndex = Math.floor(lbPair.activeId / MAX_BIN_PER_ARRAY);
  const nextArrayStart = (currentArrayIndex + 1) * MAX_BIN_PER_ARRAY;  // 2940

  const lowerBinId = nextArrayStart - 5;  // 2935 (in array 41)
  const upperBinId = lowerBinId + 9;       // 2944 (in array 42)

  // Derive bin arrays
  const lowerArrayIndex = binIdToBinArrayIndex(lowerBinId);
  const upperArrayIndex = binIdToBinArrayIndex(upperBinId);
  const binArrayLower = await deriveBinArray(DLMM_POOL, lowerArrayIndex);
  const binArrayUpper = await deriveBinArray(DLMM_POOL, upperArrayIndex);
  console.log(`  Bin Array Lower (index ${lowerArrayIndex}): ${binArrayLower}`);
  console.log(`  Bin Array Upper (index ${upperArrayIndex}): ${binArrayUpper}`);

  // Note: bin_array_bitmap_extension is optional - we pass None for permissionless pools

  // Build liquidity parameter
  // Since our position (2935-2944) is ABOVE active bin (2882),
  // we can only deposit token X (bins above active only hold the base token)
  // Distribution values are in basis points (10000 = 100%)
  const targetBin = nextArrayStart;  // 2940 - first bin in array 42
  const liquidityParameter: LiquidityParameter = {
    amountX: BigInt(1_000_000),  // 1 token X (6 decimals)
    amountY: BigInt(0),          // No Y for bins above active
    binLiquidityDist: [
      {
        binId: targetBin,
        distributionX: 10000,  // 100% of X to this bin
        distributionY: 0,      // No Y distribution
      },
    ],
  };

  console.log("\n--- Liquidity Parameters ---");
  console.log(`  Amount X: ${liquidityParameter.amountX}`);
  console.log(`  Amount Y: ${liquidityParameter.amountY}`);
  console.log(`  Target Bin: ${targetBin} (position range: ${lowerBinId}-${upperBinId})`);

  // Check if bin arrays exist, initialize if needed (separate transactions)
  const [binArrayLowerAccount, binArrayUpperAccount] = await Promise.all([
    rpc.getAccountInfo(binArrayLower, { encoding: "base64" }).send(),
    rpc.getAccountInfo(binArrayUpper, { encoding: "base64" }).send(),
  ]);

  // Initialize lower bin array if needed
  if (!binArrayLowerAccount.value) {
    console.log(`\nInitializing lower bin array (index ${lowerArrayIndex})...`);
    const { value: initBlockhash } = await rpc.getLatestBlockhash().send();
    const initBinArrayIx = buildInitBinArrayInstruction(
      signer,
      DLMM_POOL,
      binArrayLower,
      lowerArrayIndex
    );

    const initTx = createTransaction({
      version: "legacy",
      feePayer: signer,
      instructions: [initBinArrayIx],
      latestBlockhash: initBlockhash,
      computeUnitLimit: 300_000,
      computeUnitPrice: 1_000,
    });

    const signedInitTx = await signTransactionMessageWithSigners(initTx);
    const initSig = getSignatureFromTransaction(signedInitTx);
    console.log(`Init Signature: ${initSig}`);

    await sendAndConfirmTransaction(signedInitTx);
    console.log("Lower bin array initialized!");
    await new Promise(resolve => setTimeout(resolve, 1000));
  } else {
    console.log("\nLower bin array already exists...");
  }

  // Initialize upper bin array if needed (and if different from lower)
  if (lowerArrayIndex !== upperArrayIndex && !binArrayUpperAccount.value) {
    console.log(`\nInitializing upper bin array (index ${upperArrayIndex})...`);
    const { value: initBlockhash } = await rpc.getLatestBlockhash().send();
    const initBinArrayIx = buildInitBinArrayInstruction(
      signer,
      DLMM_POOL,
      binArrayUpper,
      upperArrayIndex
    );

    const initTx = createTransaction({
      version: "legacy",
      feePayer: signer,
      instructions: [initBinArrayIx],
      latestBlockhash: initBlockhash,
      computeUnitLimit: 300_000,
      computeUnitPrice: 1_000,
    });

    const signedInitTx = await signTransactionMessageWithSigners(initTx);
    const initSig = getSignatureFromTransaction(signedInitTx);
    console.log(`Init Signature: ${initSig}`);

    await sendAndConfirmTransaction(signedInitTx);
    console.log("Upper bin array initialized!");
    await new Promise(resolve => setTimeout(resolve, 1000));
  } else if (lowerArrayIndex === upperArrayIndex) {
    console.log("Upper bin array same as lower, skipping...");
  } else {
    console.log("Upper bin array already exists...");
  }

  // Now add liquidity
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();

  const addLiqIx = buildAddLiquidityInstruction(
    signer,
    position,
    DLMM_POOL,
    userTokenX,
    userTokenY,
    lbPair.reserveX,
    lbPair.reserveY,
    lbPair.tokenXMint,
    lbPair.tokenYMint,
    binArrayLower,
    binArrayUpper,
    liquidityParameter
  );

  const tx = createTransaction({
    version: "legacy",
    feePayer: signer,
    instructions: [addLiqIx],
    latestBlockhash,
    computeUnitLimit: 400_000,
    computeUnitPrice: 1_000,
  });

  console.log("\nSigning add liquidity transaction...");
  const signedTx = await signTransactionMessageWithSigners(tx);
  const signature = getSignatureFromTransaction(signedTx);
  console.log(`Signature: ${signature}`);
  console.log(`Explorer: ${getExplorerLink({ transaction: signature, cluster: "devnet" })}`);

  console.log("\nSending transaction...");
  try {
    await sendAndConfirmTransaction(signedTx);
    console.log("\n=== Liquidity Added Successfully! ===");
  } catch (error) {
    console.error("Transaction failed:", error);
  }
}

main().catch(console.error);
