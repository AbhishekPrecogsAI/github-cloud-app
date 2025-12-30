import express from "express";
import passport from "passport";
import { githubCallback } from "../controllers/auth.controller.js";

const router = express.Router();

/**
 * Step 1: Redirect user to GitHub OAuth
 */
router.get(
  "/github",
  passport.authenticate("github", {
    session: false,
    scope: ["read:user", "user:email", "read:org"]
  })
);

/**
 * Step 2: GitHub redirects back here
 */
router.get(
  "/github/callback",
  passport.authenticate("github", {
    session: false,
    failureRedirect: `${process.env.FRONTEND_URL}/auth/error`
  }),
  githubCallback
);

export default router;
