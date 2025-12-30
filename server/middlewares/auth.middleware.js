import jwt from "jsonwebtoken";
import User from "../models/User.js";

export const authenticate = async (req, res, next) => {
  const token = req.headers.authorization?.split(" ")[1];
  if (!token) return res.sendStatus(401);

  const payload = jwt.verify(token, process.env.JWT_SECRET);
  const user = await User.findById(payload.userId);

  if (!user || user.provider !== payload.provider) {
    return res.sendStatus(401);
  }

  req.user = user;
  next();
};
