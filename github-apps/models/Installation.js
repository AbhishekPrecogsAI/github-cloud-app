
import mongoose from 'mongoose';
const InstallationSchema = new mongoose.Schema({
  installationId: { type: Number, unique: true },
  accountId: Number,
  accountLogin: String,
  accountType: String, // User/Organization
  repos: [{ id: Number, name: String, full_name: String, private: Boolean }],
  // optionally store which user connected it
  connectedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  createdAt: { type: Date, default: Date.now },
});

const Installation = mongoose.model('Installation', InstallationSchema);
export default Installation;
