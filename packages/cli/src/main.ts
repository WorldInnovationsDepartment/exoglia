#!/usr/bin/env bun

if (process.argv.includes("--version")) {
  console.log("exo 0.1.0");
} else {
  console.error("exo: not implemented yet");
  process.exit(1);
}
