// models/Organization.js
import mongoose from "mongoose";

const organizationSchema = new mongoose.Schema(
  {
    provider: {
      type: String,
      enum: ["github"],
      required: true
    },

    type: {
      type: String,
      enum: ["personal", "github"],
      required: true
    },

    name: String,          // Display name
    slug: String,          // org login or username

    providerOrgId: String, // GitHub org/user ID (string)
    installationId: Number,

    createdBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "User"
    }
  },
  { timestamps: true }
);

export default mongoose.model("Organization", organizationSchema);
