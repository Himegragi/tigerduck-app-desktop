import process from "node:process";
import { generateLocalizations } from "./localizations.mjs";
import { checked } from "./quality-result.mjs";

await checked("Translations", generateLocalizations, process.env.GITHUB_STEP_SUMMARY);
