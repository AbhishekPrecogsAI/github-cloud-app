// controllers/auth.controller.js
import Session from "../models/Session.js";
import {
  generateSessionToken,
  hashSessionToken
} from "../utils/sessionToken.js";

export const githubCallback = async (req, res) => {
  try {
    const user = req.user; // set by passport GitHub strategy

    // 1️⃣ Generate opaque session token
    const rawToken = generateSessionToken();
    const tokenHash = hashSessionToken(rawToken);

    // 2️⃣ Store hashed token in DB
    await Session.create({
      userId: user._id,
      tokenHash,
      userAgent: req.headers["user-agent"],
      ipAddress: req.ip,
      lastUsedAt: new Date(),
      expiresAt: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000) // 30 days
    });

    // 3️⃣ Set httpOnly cookie
    res.cookie("session", rawToken, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: 30 * 24 * 60 * 60 * 1000
    });

    // 4️⃣ Redirect WITHOUT token in URL
    res.redirect(`${process.env.FRONTEND_URL}/auth/success`);
  } catch (err) {
    console.error("OAuth session creation failed", err);
    res.redirect(`${process.env.FRONTEND_URL}/auth/error`);
  }
};
