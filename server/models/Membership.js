import mongoose from "mongoose";

const MembershipSchema = new mongoose.Schema(
  {
    userId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User",
      required: true,
      index: true
    },

    orgId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Organization",
      required: true,
      index: true
    },

    role: {
      type: String,
      enum: ["owner", "admin", "member"],
      required: true
    },

    source: {
      type: String,
      enum: ["github", "gitlab", "bitbucket"],
      required: true
    },

    syncedAt: { type: Date, default: Date.now }
  },
  { timestamps: true }
);

MembershipSchema.index(
  { userId: 1, orgId: 1 },
  { unique: true }
);

export default mongoose.model("Membership", MembershipSchema);
