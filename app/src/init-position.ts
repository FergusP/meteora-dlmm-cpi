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
} from "gill";
import { loadKeypairSignerFromFile } from "gill/node";
import {
  DLMM_POSITION_PROGRAM,
  DLMM_PROGRAM,
  SYSTEM_PROGRAM,
  RENT_SYSVAR,
} from "./constants.js";

// Instruction discriminator for initialize_position (from IDL)
const INIT_POSITION_DISCRIMINATOR = new Uint8Array([219, 192, 234, 71, 190, 191, 102, 80]);

// DLMM Event Authority PDA
async function getDlmmEventAuthority(): Promise<Address> {
  // Event authority is derived as PDA with seeds ["__event_authority"]
  // For simplicity, we use the known address
  return address("D1ZN9Wj1fRSUQfCjhvnu1hqDMT7hzjzBBpi12nVniYD6");
}

interface InitPositionParams {
  lbPair: Address;         // DLMM pool address
  lowerBinId: number;      // Lower bin ID for position
  width: number;           // Width of position in bins
}

function buildInitPositionInstruction(
  payer: TransactionSigner,
  position: TransactionSigner,
  params: InitPositionParams,
  eventAuthority: Address
): IInstruction {
  // Build instruction data: discriminator (8) + lower_bin_id (4) + width (4)
  const data = new Uint8Array(16);
  data.set(INIT_POSITION_DISCRIMINATOR, 0);

  const view = new DataView(data.buffer);
  view.setInt32(8, params.lowerBinId, true);   // little-endian i32
  view.setInt32(12, params.width, true);        // little-endian i32

  return {
    programAddress: DLMM_POSITION_PROGRAM,
    accounts: [
      { address: payer.address, role: 3, signer: payer },    // payer (signer + writable)
      { address: position.address, role: 3, signer: position }, // position (signer + writable)
      { address: params.lbPair, role: 0 },                    // lb_pair (readonly)
      { address: payer.address, role: 2, signer: payer },    // owner (signer)
      { address: SYSTEM_PROGRAM, role: 0 },                   // system_program
      { address: RENT_SYSVAR, role: 0 },                      // rent
      { address: eventAuthority, role: 0 },                   // event_authority
      { address: DLMM_PROGRAM, role: 0 },                     // dlmm_program
    ],
    data,
  };
}

async function main() {
  console.log("=== Initialize DLMM Position via CPI ===\n");

  const walletPath = process.env.WALLET_PATH!;
  const rpcUrl = process.env.RPC_URL!;

  // Load wallet
  const signer = await loadKeypairSignerFromFile(walletPath);
  console.log(`Wallet: ${signer.address}`);

  // Connect to RPC
  const { rpc, sendAndConfirmTransaction } = createSolanaClient({
    urlOrMoniker: rpcUrl,
  });

  // Generate a new keypair for the position account
  const positionKeypair = await generateKeyPairSigner();
  console.log(`Position address: ${positionKeypair.address}`);

  // DLMM pool address (create with meteora-invent dlmm pool type)
  const DLMM_POOL = address(process.env.DLMM_POOL!);

  // First, fetch the pool's active bin
  const poolAccount = await rpc.getAccountInfo(DLMM_POOL, { encoding: "base64" }).send();
  if (!poolAccount.value) {
    throw new Error("Pool account not found");
  }
  const poolData = Buffer.from(poolAccount.value.data[0], "base64");
  // Active bin is at offset: 8 (disc) + 32 (static) + 32 (var) + 1 + 2 + 1 = 76
  const activeBin = new DataView(poolData.buffer, poolData.byteOffset).getInt32(76, true);
  console.log(`  Active Bin: ${activeBin}`);

  // Position parameters - create position that spans two bin arrays to avoid CPI borrow conflict
  // Bin array index = floor(binId / 70)
  // Array 41 covers bins 2870-2939, Array 42 covers 2940-3009
  // We want lower bin in array 41 and upper bin in array 42
  const MAX_BIN_PER_ARRAY = 70;
  const currentArrayIndex = Math.floor(activeBin / MAX_BIN_PER_ARRAY);
  const nextArrayStart = (currentArrayIndex + 1) * MAX_BIN_PER_ARRAY;  // 2940

  const width = 10;        // 10 bins wide
  // Position bins from 2935 to 2944 (spans array 41 and 42)
  const lowerBinId = nextArrayStart - 5;  // 5 bins before array boundary

  console.log("\n--- Position Parameters ---");
  console.log(`  Pool: ${DLMM_POOL}`);
  console.log(`  Lower Bin ID: ${lowerBinId}`);
  console.log(`  Width: ${width} bins`);

  // Build transaction
  const { value: latestBlockhash } = await rpc.getLatestBlockhash().send();
  const eventAuthority = await getDlmmEventAuthority();

  const initIx = buildInitPositionInstruction(
    signer,
    positionKeypair,
    {
      lbPair: DLMM_POOL,
      lowerBinId,
      width,
    },
    eventAuthority
  );

  const tx = createTransaction({
    version: "legacy",
    feePayer: signer,
    instructions: [initIx],
    latestBlockhash,
    computeUnitLimit: 200_000,
    computeUnitPrice: 1_000,
  });

  // Sign with both payer and position keypair
  console.log("\nSigning transaction...");
  const signedTx = await signTransactionMessageWithSigners(tx);
  const signature = getSignatureFromTransaction(signedTx);
  console.log(`Signature: ${signature}`);
  console.log(`Explorer: ${getExplorerLink({ transaction: signature, cluster: "devnet" })}`);

  // Send
  console.log("\nSending transaction...");
  try {
    await sendAndConfirmTransaction(signedTx);
    console.log("\n=== Position Created Successfully! ===");
    console.log(`Position: ${positionKeypair.address}`);
  } catch (error) {
    console.error("Transaction failed:", error);
  }
}

main().catch(console.error);
