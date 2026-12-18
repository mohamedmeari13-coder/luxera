/*
 * Payment providers, from the command line (the admin screen for this comes in phase F).
 *   npm run payments                          what is set up, for test and live
 *   npm run payments -- enable stripe         switch a provider on (test mode unless --live)
 *   npm run payments -- disable stripe
 *   npm run payments -- currencies cardcom ILS,USD
 *   npm run payments -- methods payplus card,bit,apple_pay
 *   npm run payments -- installments tranzila 6
 * Keys are never typed here: they go in .env.local (see .env.example), one set per mode.
 */
import "./load-env";
import { connectFromEnv, migrateIfLocal } from "../src/db/connect";
import { seedReferenceData } from "../src/db/seed/reference";
import type { CurrencyCode } from "../src/lib/money/currencies";
import {
  paymentMethods,
  providerCapabilities,
  providerNames,
  type PaymentMethod,
  type ProviderCode,
} from "../src/lib/payments/capabilities";
import {
  providerStates,
  setProviderEnabled,
} from "../src/lib/payments/registry";

const codes = Object.keys(providerCapabilities) as ProviderCode[];

async function main() {
  const args = process.argv.slice(2);
  const live = args.includes("--live");
  const [command = "status", code, value] = args.filter(
    (a) => !a.startsWith("--"),
  );
  const mode = live ? "live" : "test";
  const connection = connectFromEnv();
  try {
    await migrateIfLocal(connection);
    await seedReferenceData(connection.db);
    const db = connection.db;
    if (command === "status") {
      for (const environment of ["test", "live"] as const) {
        console.log(`\n${environment.toUpperCase()} mode`);
        for (const state of await providerStates(db, environment)) {
          const keys = state.configured
            ? "keys present"
            : state.problems.length > 0
              ? `keys wrong: ${state.problems.join("; ")}`
              : `keys missing: ${state.missing.join(", ")}`;
          console.log(
            `  ${providerNames[state.code].padEnd(9)} ${state.enabled ? "ON " : "off"}  ${keys}\n` +
              `            currencies ${state.currencies.join(", ") || "none"}; shown methods ${state.methods.join(", ")}` +
              (state.maxInstallments > 1
                ? `; up to ${state.maxInstallments} installments`
                : ""),
          );
        }
      }
      console.log(
        "\nCustomers see a provider only when it is ON and its keys are present for the server's mode.",
      );
      return;
    }
    if (!code || !codes.includes(code as ProviderCode)) {
      throw new Error(`Name a provider: ${codes.join(", ")}`);
    }
    const provider = code as ProviderCode;
    const [state] = (await providerStates(db, mode)).filter(
      (s) => s.code === provider,
    );
    if (!state) throw new Error("provider row missing");
    switch (command) {
      case "enable":
        await setProviderEnabled(db, provider, mode, true);
        console.log(`${providerNames[provider]} is ON in ${mode} mode.`);
        if (!state.configured)
          console.log(
            `It stays hidden from customers until its ${mode} keys are in .env.local: ${[...state.missing, ...state.problems].join(", ")}`,
          );
        return;
      case "disable":
        await setProviderEnabled(db, provider, mode, false);
        console.log(`${providerNames[provider]} is off in ${mode} mode.`);
        return;
      case "currencies": {
        const list = (value ?? "").toUpperCase().split(",").filter(Boolean);
        const capable = providerCapabilities[provider]
          .currencies as readonly string[];
        const wrong = list.filter((c) => !capable.includes(c));
        if (list.length === 0 || wrong.length > 0)
          throw new Error(
            `${providerNames[provider]} can take: ${capable.join(", ")}`,
          );
        await setProviderEnabled(db, provider, mode, state.enabled, {
          currencies: list as CurrencyCode[],
        });
        console.log(
          `${providerNames[provider]} (${mode}) takes ${list.join(", ")}.`,
        );
        return;
      }
      case "methods": {
        const list = (value ?? "").toLowerCase().split(",").filter(Boolean);
        const capable = providerCapabilities[provider]
          .methods as readonly string[];
        const wrong = list.filter((m) => !capable.includes(m));
        if (list.length === 0 || wrong.length > 0)
          throw new Error(
            `${providerNames[provider]} can offer: ${capable.join(", ")} (all: ${paymentMethods.join(", ")})`,
          );
        await setProviderEnabled(db, provider, mode, state.enabled, {
          methods: list as PaymentMethod[],
        });
        console.log(
          `Customers are told ${providerNames[provider]} (${mode}) offers ${list.join(", ")}.`,
        );
        return;
      }
      case "installments": {
        const count = Number(value);
        if (!Number.isInteger(count) || count < 1 || count > 36)
          throw new Error("Give a number from 1 (no installments) to 36.");
        await setProviderEnabled(db, provider, mode, state.enabled, {
          maxInstallments: count,
        });
        console.log(
          count === 1
            ? `${providerNames[provider]} (${mode}) offers no installments.`
            : `${providerNames[provider]} (${mode}) offers up to ${count} payments on shekel orders.`,
        );
        return;
      }
      default:
        throw new Error(`Unknown command "${command}".`);
    }
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
