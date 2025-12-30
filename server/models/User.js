import mongoose from "mongoose";

const UserSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: ["github", "gitlab", "bitbucket"],
      required: true,
      index: true
    },

    providerUserId: {
      type: String,
      required: true,
      index: true
    },

    username: { type: String, required: true },
    email: { type: String, index: true },
    avatarUrl: String,

    status: {
      type: String,
      enum: ["active", "suspended"],
      default: "active"
    },

    lastLoginAt: Date
  },
  { timestamps: true }
);

UserSchema.index(
  { provider: 1, providerUserId: 1 },
  { unique: true }
);

export default mongoose.model("User", UserSchema);
