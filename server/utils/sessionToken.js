// utils/sessionToken.js
import crypto from "crypto";

export const generateSessionToken = () =>
  crypto.randomBytes(48).toString("hex");

export const hashSessionToken = (token) =>
  crypto.createHash("sha256").update(token).digest("hex");
