import "dotenv/config";
import {
  createSolanaClient,
  signTransactionMessageWithSigners,
  getSignatureFromTransaction,
  getExplorerLink,
  address,
  createTransaction,
  generateKeyPairSigner,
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
  RENT_SYSVAR,
} from "./constants.js";

// Instruction discriminators
const INIT_POSITION_DISCRIMINATOR = new Uint8Array([219, 192, 234, 71, 190, 191, 102, 80]);
const ADD_LIQUIDITY_DISCRIMINATOR = new Uint8Array([181, 157, 89, 67, 143, 182, 52, 72]);
const INIT_BIN_ARRAY_DISCRIMINATOR = new Uint8Array([35, 86, 19, 185, 78, 212, 75, 211]);

const EVENT_AUTHORITY = address("D1ZN9Wj1fRSUQfCjhvnu1hqDMT7hzjzBBpi12nVniYD6");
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

function parseLbPairData(data: Uint8Array): LbPairData {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const offset = 8;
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

function binIdToBinArrayIndex(binId: number): bigint {
  const MAX_BIN_PER_ARRAY = 70;
  return BigInt(Math.floor(binId / MAX_BIN_PER_ARRAY));
}

async function deriveAta(mint: Address, owner: Address): Promise<Address> {
  const encoder = getAddressEncoder();
  const [ata] = await getProgramDerivedAddress({
    programAddress: address("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL"),
    seeds: [encoder.encode(owner), encoder.encode(TOKEN_PROGRAM), encoder.encode(mint)],
  });
  return ata;
}

function serializeLiquidityParameter(param: LiquidityParameter): Uint8Array {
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

function buildInitBinArrayInstruction(
  funder: TransactionSigner,
  lbPair: Address,
  binArray: Address,
  index: bigint
): IInstruction {
  const data = new Uint8Array(16);
  data.set(INIT_BIN_ARRAY_DISCRIMINATOR, 0);
  const view = new DataView(data.buffer);
  view.setBigInt64(8, index, true);
  return {
    programAddress: DLMM_PROGRAM,
    accounts: [
      { address: lbPair, role: 0 },
      { address: binArray, role: 1 },
      { address: funder.address, role: 3, signer: funder },
      { address: SYSTEM_PROGRAM, role: 0 },
    ],
    data,
  };
}

function buildInitPositionInstruction(
  payer: TransactionSigner,
  position: TransactionSigner,
  lbPair: Address,
  lowerBinId: number,
  width: number
): IInstruction {
  const data = new Uint8Array(16);
  data.set(INIT_POSITION_DISCRIMINATOR, 0);
  const view = new DataView(data.buffer);
  view.setInt32(8, lowerBinId, true);
  view.setInt32(12, width, true);
  return {
    programAddress: DLMM_POSITION_PROGRAM,
    accounts: [
      { address: payer.address, role: 3, signer: payer },
      { address: position.address, role: 3, signer: position },
      { address: lbPair, role: 0 },
      { address: payer.address, role: 2, signer: payer },
      { address: SYSTEM_PROGRAM, role: 0 },
      { address: RENT_SYSVAR, role: 0 },
      { address: EVENT_AUTHORITY, role: 0 },
      { address: DLMM_PROGRAM, role: 0 },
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
      { address: position, role: 1 },
      { address: lbPair, role: 1 },
      { address: DLMM_POSITION_PROGRAM, role: 0 },  // bin_array_bitmap_extension = None
      { address: userTokenX, role: 1 },
      { address: userTokenY, role: 1 },
      { address: reserveX, role: 1 },
      { address: reserveY, role: 1 },
      { address: tokenXMint, role: 0 },
      { address: tokenYMint, role: 0 },
      { address: binArrayLower, role: 1 },
      { address: binArrayUpper, role: 1 },
      { address: sender.address, role: 2, signer: sender },
      { address: TOKEN_PROGRAM, role: 0 },
      { address: TOKEN_PROGRAM, role: 0 },
      { address: EVENT_AUTHORITY, role: 0 },
      { address: DLMM_PROGRAM, role: 0 },
    ],
    data,
  };
}

async function initBinArrayIfNeeded(
  rpc: any,
  sendAndConfirmTransaction: any,
  signer: TransactionSigner,
  lbPair: Address,
  binArray: Address,
  index: bigint
): Promise<void> {
  const account = await rpc.getAccountInfo(binArray, { encoding: "base64" }).send();
  if (!account.value) {
    console.log(`  Initializing bin array (index ${index})...`);
    const { value: blockhash } = await rpc.getLatestBlockhash().send();
    const ix = buildInitBinArrayInstruction(signer, lbPair, binArray, index);
    const tx = createTransaction({
      version: "legacy",
      feePayer: signer,
      instructions: [ix],
      latestBlockhash: blockhash,
      computeUnitLimit: 300_000,
      computeUnitPrice: 1_000,
    });
    const signedTx = await signTransactionMessageWithSigners(tx);
    await sendAndConfirmTransaction(signedTx);
    console.log(`  Bin array ${index} initialized!`);
  } else {
    console.log(`  Bin array ${index} already exists`);
  }
}

async function main() {
  console.log("=== Test Double-Sided Liquidity (Both Tokens) ===\n");

  const walletPath = process.env.WALLET_PATH!;
  const rpcUrl = process.env.RPC_URL!;
  const DLMM_POOL = address(process.env.DLMM_POOL!);

  const signer = await loadKeypairSignerFromFile(walletPath);
  console.log(`Wallet: ${signer.address}`);

  const { rpc, sendAndConfirmTransaction } = createSolanaClient({ urlOrMoniker: rpcUrl });

  // Fetch pool data
  console.log("\nFetching pool data...");
  const poolAccount = await rpc.getAccountInfo(DLMM_POOL, { encoding: "base64" }).send();
  if (!poolAccount.value) throw new Error("Pool not found");

  const poolData = Buffer.from(poolAccount.value.data[0], "base64");
  const lbPair = parseLbPairData(new Uint8Array(poolData));

  console.log(`  Pool: ${DLMM_POOL}`);
  console.log(`  Token X: ${lbPair.tokenXMint}`);
  console.log(`  Token Y: ${lbPair.tokenYMint}`);
  console.log(`  Active Bin: ${lbPair.activeId}`);
  console.log(`  Bin Step: ${lbPair.binStep}`);

  // Create position that SPANS the active bin AND two bin arrays
  // Bin array 41 covers 2870-2939, array 42 covers 2940-3009
  // Active bin is 2882, which is in array 41
  // We need position to span two different bin arrays to avoid CPI borrow conflict
  //
  // Strategy: Position from 2935 to 2944 spans arrays 41 and 42
  // BUT we need to include active bin (2882) for double-sided liquidity
  //
  // Solution: Make position span from bin 2875 to bin 2944 (70 bins)
  // This spans array 41 (2870-2939) and array 42 (2940-3009)
  // AND includes active bin 2882
  const MAX_BIN_PER_ARRAY = 70;
  const activeArrayIndex = Math.floor(lbPair.activeId / MAX_BIN_PER_ARRAY);
  const nextArrayStart = (activeArrayIndex + 1) * MAX_BIN_PER_ARRAY;  // 2940

  // Position: from 5 bins below active to 5 bins into next array
  // This ensures we span two arrays AND include active bin
  const lowerBinId = lbPair.activeId - 5;  // 2877
  const upperBinId = nextArrayStart + 4;    // 2944
  const width = upperBinId - lowerBinId + 1; // 68 bins

  console.log(`\n--- Position Parameters (centered on active bin) ---`);
  console.log(`  Lower Bin: ${lowerBinId}`);
  console.log(`  Upper Bin: ${upperBinId}`);
  console.log(`  Width: ${width} bins`);
  console.log(`  Active Bin: ${lbPair.activeId} (included in range)`);

  // Derive bin arrays
  const lowerArrayIndex = binIdToBinArrayIndex(lowerBinId);
  const upperArrayIndex = binIdToBinArrayIndex(upperBinId);
  const binArrayLower = await deriveBinArray(DLMM_POOL, lowerArrayIndex);
  const binArrayUpper = await deriveBinArray(DLMM_POOL, upperArrayIndex);

  console.log(`\n  Bin Array Lower (index ${lowerArrayIndex}): ${binArrayLower}`);
  console.log(`  Bin Array Upper (index ${upperArrayIndex}): ${binArrayUpper}`);

  // Initialize bin arrays if needed
  console.log("\nChecking bin arrays...");
  await initBinArrayIfNeeded(rpc, sendAndConfirmTransaction, signer, DLMM_POOL, binArrayLower, lowerArrayIndex);
  if (lowerArrayIndex !== upperArrayIndex) {
    await initBinArrayIfNeeded(rpc, sendAndConfirmTransaction, signer, DLMM_POOL, binArrayUpper, upperArrayIndex);
  }

  // Step 1: Create new position via CPI
  console.log("\n--- Step 1: Create Position ---");
  const positionKeypair = await generateKeyPairSigner();
  console.log(`  Position address: ${positionKeypair.address}`);

  const { value: initBlockhash } = await rpc.getLatestBlockhash().send();
  const initIx = buildInitPositionInstruction(signer, positionKeypair, DLMM_POOL, lowerBinId, width);
  const initTx = createTransaction({
    version: "legacy",
    feePayer: signer,
    instructions: [initIx],
    latestBlockhash: initBlockhash,
    computeUnitLimit: 200_000,
    computeUnitPrice: 1_000,
  });

  const signedInitTx = await signTransactionMessageWithSigners(initTx);
  const initSig = getSignatureFromTransaction(signedInitTx);
  console.log(`  Signature: ${initSig}`);

  await sendAndConfirmTransaction(signedInitTx);
  console.log("  Position created!");

  // Step 2: Add double-sided liquidity
  console.log("\n--- Step 2: Add Double-Sided Liquidity ---");

  const userTokenX = await deriveAta(lbPair.tokenXMint, signer.address);
  const userTokenY = await deriveAta(lbPair.tokenYMint, signer.address);
  console.log(`  User Token X ATA: ${userTokenX}`);
  console.log(`  User Token Y ATA: ${userTokenY}`);

  // Simplest double-sided case: deposit only to the active bin
  // Active bin can hold both X and Y tokens
  const binLiquidityDist: BinLiquidityDistribution[] = [
    {
      binId: lbPair.activeId,
      distributionX: 10000,  // 100% of X to active bin
      distributionY: 10000,  // 100% of Y to active bin
    },
  ];

  const liquidityParameter: LiquidityParameter = {
    amountX: BigInt(1_000_000),  // 1 token X (assumes 6 decimals)
    amountY: BigInt(10_000_000), // 0.01 SOL (9 decimals) - Y is WSOL
    binLiquidityDist,
  };

  console.log(`  Amount X: ${liquidityParameter.amountX}`);
  console.log(`  Amount Y: ${liquidityParameter.amountY}`);
  console.log(`  Bins: ${binLiquidityDist.map(b => b.binId).join(", ")}`);

  const { value: addBlockhash } = await rpc.getLatestBlockhash().send();
  const addIx = buildAddLiquidityInstruction(
    signer,
    positionKeypair.address,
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

  const addTx = createTransaction({
    version: "legacy",
    feePayer: signer,
    instructions: [addIx],
    latestBlockhash: addBlockhash,
    computeUnitLimit: 400_000,
    computeUnitPrice: 1_000,
  });

  const signedAddTx = await signTransactionMessageWithSigners(addTx);
  const addSig = getSignatureFromTransaction(signedAddTx);
  console.log(`  Signature: ${addSig}`);
  console.log(`  Explorer: ${getExplorerLink({ transaction: addSig, cluster: "devnet" })}`);

  try {
    await sendAndConfirmTransaction(signedAddTx);
    console.log("\n=== Double-Sided Liquidity Added Successfully! ===");
    console.log(`Position: ${positionKeypair.address}`);
  } catch (error) {
    console.error("\nTransaction failed:", error);
  }
}

main().catch(console.error);
