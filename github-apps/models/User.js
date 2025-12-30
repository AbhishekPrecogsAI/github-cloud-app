// models/User.js
import mongoose from 'mongoose';
const UserSchema = new mongoose.Schema({
  githubId: String,
  username: String,
  accessToken: String, // user OAuth token
  avatarUrl: String,
  email: String,
  createdAt: { type: Date, default: Date.now },
});

const User = mongoose.model('User', UserSchema);
export default User;
