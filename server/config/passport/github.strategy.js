import passport from "passport";
import { Strategy as GitHubStrategy } from "passport-github2";
import User from "../../models/User.js";
import Organization from "../../models/Organization.js";
import Membership from "../../models/Membership.js";

console.log(process.env.GITHUB_CLIENT_ID, process.env.GITHUB_CLIENT_SECRET);
passport.use(
  new GitHubStrategy(
    {
      clientID: process.env.GITHUB_CLIENT_ID,
      clientSecret: process.env.GITHUB_CLIENT_SECRET,
      callbackURL: "/auth/github/callback",
      scope: ["read:user", "user:email", "read:org"],
      state: true // Enable state parameter for CSRF protection
    },
    async (accessToken, refreshToken, profile, done) => {
      try {
        let user = await User.findOne({
          provider: "github",
          providerUserId: profile.id
        });

        if (!user) {
          user = await User.create({
            provider: "github",
            providerUserId: profile.id,
            username: profile.username,
            email: profile.emails?.[0]?.value,
            avatarUrl: profile.photos?.[0]?.value
          });

          // 🔑 Create personal org
          const org = await Organization.create({
            provider: "github",
            type: "personal",
            name: `${profile.username} (Personal)`,
            slug: profile.username,
            providerUserId: profile.id
          });

          await Membership.create({
            userId: user._id,
            orgId: org._id,
            role: "owner",
            source: "github"
          });
        }

        user.lastLoginAt = new Date();
        await user.save();

        return done(null, user);
      } catch (err) {
        done(err);
      }
    }
  )
);
