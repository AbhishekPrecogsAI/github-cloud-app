import mongoose from "mongoose";

const OrganizationSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: ["github", "gitlab", "bitbucket"],
      required: true,
      index: true
    },

    type: {
      type: String,
      enum: ["personal", "org"],
      required: true
    },

    name: { type: String, required: true },
    slug: { type: String, index: true },

    providerOrgId: { type: String, index: true },
    providerUserId: { type: String, index: true },

    installationId: { type: String, index: true },

    plan: {
      type: String,
      enum: ["free", "pro", "enterprise"],
      default: "free"
    },

    isActive: { type: Boolean, default: true },
    installedAt: Date
  },
  { timestamps: true }
);

OrganizationSchema.index(
  { provider: 1, providerOrgId: 1 },
  { unique: true, sparse: true }
);

OrganizationSchema.index(
  { provider: 1, providerUserId: 1, type: 1 },
  { unique: true, sparse: true }
);

export default mongoose.model("Organization", OrganizationSchema);
