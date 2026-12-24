import { existsSync, writeFileSync } from "node:fs";
import { writeBunTypes } from "./bun-types.ts";
import { BAKEFILE_DTS_TEMPLATE, BAKEFILE_TEMPLATE } from "./templates.ts";

/** Bakefile.d.ts と、それが参照する Bun の型を書き出す */
function writeTypes(): void {
  writeFileSync("Bakefile.d.ts", BAKEFILE_DTS_TEMPLATE);
  if (writeBunTypes(process.cwd())) {
    console.log("Wrote bundled Bun types to .overbake/types");
  }
}

export async function init(typesOnly: boolean = false): Promise<void> {
  if (typesOnly) {
    writeTypes();
    console.log("Updated Bakefile.d.ts");
    return;
  }

  if (existsSync("Bakefile.ts") || existsSync("Bakefile.d.ts")) {
    throw new Error("Bakefile.ts or Bakefile.d.ts already exists");
  }

  writeFileSync("Bakefile.ts", BAKEFILE_TEMPLATE);
  writeTypes();
  console.log("Created Bakefile.ts and Bakefile.d.ts");
}
