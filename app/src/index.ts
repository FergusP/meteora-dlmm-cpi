import "dotenv/config";
import {
  createSolanaClient,
  signTransactionMessageWithSigners,
  getSignatureFromTransaction,
  getExplorerLink,
  address,
  createTransaction,
  type IInstruction,
} from "gill";
import { loadKeypairSignerFromFile } from "gill/node";
import { DLMM_POSITION_PROGRAM, DLMM_PROGRAM, SYSTEM_PROGRAM, RENT_SYSVAR, TOKEN_PROGRAM } from "./constants.js";

// Instruction discriminators from IDL
const INIT_POSITION_DISCRIMINATOR = new Uint8Array([77, 8, 207, 39, 250, 46, 125, 127]);

async function main() {
  console.log("=== DLMM Position CPI Demo (Devnet) ===\n");

  const walletPath = process.env.WALLET_PATH!;
  const rpcUrl = process.env.RPC_URL!;

  console.log(`Loading wallet from: ${walletPath}`);
  const signer = await loadKeypairSignerFromFile(walletPath);
  console.log(`Wallet address: ${signer.address}\n`);

  console.log(`Connecting to: ${rpcUrl}`);
  const { rpc, sendAndConfirmTransaction } = createSolanaClient({
    urlOrMoniker: rpcUrl,
  });

  // Get balance
  const balance = await rpc.getBalance(signer.address).send();
  console.log(`Balance: ${Number(balance.value) / 1e9} SOL\n`);

  console.log("Program addresses:");
  console.log(`  DLMM Position CPI: ${DLMM_POSITION_PROGRAM}`);
  console.log(`  DLMM (Meteora): ${DLMM_PROGRAM}`);

  console.log("\n=== Ready to initialize positions ===");
  console.log("Use 'yarn init-position' to create a position in a DLMM pool");
}

main().catch(console.error);
