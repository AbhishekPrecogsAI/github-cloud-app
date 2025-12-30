

console.log(process.env.GITHUB_CLIENT_ID, process.env.GITHUB_CLIENT_SECRET);

import express from "express";
import passport from "passport";
import "./config/passport/github.strategy.js";
import authRoutes from "./routes/auth.routes.js";

const app = express();

app.use(passport.initialize());
app.use("/auth", authRoutes);

export default app;
