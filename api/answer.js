import { makeHandler } from "../lib/adapter.js";

export const { GET, POST, OPTIONS } = makeHandler("/answer");
