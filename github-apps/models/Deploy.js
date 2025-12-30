import mongoose from 'mongoose';
const DeploySchema = new mongoose.Schema({
  installationId: Number,
  repoFullName: String,
  ref: String,
  status: { type: String, enum: ['queued','building','ready','failed'], default: 'queued' },
  buildLogUrl: String,
  createdAt: { type: Date, default: Date.now },
  meta: Object
});

const Deploy = mongoose.model('Deploy', DeploySchema);
export default Deploy;
