const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const Otp = require("../models/Otp");
const User = require("../models/User");
const { signToken, ok } = require("../utils/token");
const asyncHandler = require("../utils/asyncHandler");
const { protect } = require("../middleware/auth");
const { sendOtpSms } = require("../services/sms.service");
const digits = Number(process.env.OTP_LENGTH || 6);

// Set or Create Password Handler (supports Bearer token in headers OR phone in body)
const setPasswordHandler = asyncHandler(async (req, res) => {
  const { password, phone } = req.body;
  if (!password || String(password).trim().length < 4) {
    return res.status(400).json({
      success: false,
      message: "Password must be at least 4 characters long",
    });
  }

  let user = null;
  // 1. Check Bearer token in headers
  const authHeader = req.headers.authorization;
  if (authHeader) {
    try {
      const token = authHeader.replace(/^Bearer\s+/i, "").trim();
      if (token) {
        const payload = jwt.verify(token, process.env.JWT_SECRET);
        user = await User.findById(payload.id);
      }
    } catch {
      // Continue to check phone
    }
  }

  // 2. Fallback to phone in body if token wasn't provided or valid
  if (!user && phone) {
    user = await User.findOne({ phone: String(phone).trim() });
  }

  if (!user) {
    return res.status(401).json({
      success: false,
      message: "Authentication required or valid phone number required",
    });
  }

  if (user.status === "deleted" || user.status === "blocked") {
    return res.status(401).json({
      success: false,
      message: "Account unavailable",
    });
  }

  user.password = await bcrypt.hash(String(password).trim(), 10);
  await user.save();

  const token = signToken(user.id);
  user.password = undefined;

  ok(res, { token, user }, "Password set successfully");
});

// Login with Phone and Password Handler
const loginHandler = asyncHandler(async (req, res) => {
  const { phone, password } = req.body;
  if (!phone || !/^[0-9]{10,15}$/.test(String(phone).trim())) {
    return res.status(400).json({
      success: false,
      message: "Valid phone number required",
    });
  }
  if (!password) {
    return res.status(400).json({
      success: false,
      message: "Password is required",
    });
  }

  const user = await User.findOne({ phone: String(phone).trim() }).select(
    "+password",
  );
  if (!user) {
    return res.status(404).json({
      success: false,
      message: "User not found with this phone number",
    });
  }

  if (user.status === "blocked") {
    return res.status(403).json({
      success: false,
      message: "Account has been blocked",
    });
  }
  if (user.status === "deleted") {
    return res.status(401).json({
      success: false,
      message: "Account unavailable",
    });
  }

  if (!user.password) {
    return res.status(400).json({
      success: false,
      message: "Password not set for this account. Please login using OTP or set a password first.",
    });
  }

  const isMatch = await bcrypt.compare(String(password).trim(), user.password);
  if (!isMatch) {
    return res.status(400).json({
      success: false,
      message: "Incorrect password. Please try again.",
    });
  }

  const token = signToken(user.id);
  user.password = undefined;
  ok(res, { token, user }, "Login successful");
});

// Password Login Routes
router.post("/login", loginHandler);
router.post("/login-password", loginHandler);

// Set / Create Password Routes (handles all common client endpoints)
router.post("/set-password", setPasswordHandler);
router.put("/set-password", setPasswordHandler);
router.patch("/set-password", setPasswordHandler);
router.post("/password", setPasswordHandler);
router.put("/password", setPasswordHandler);
router.patch("/password", setPasswordHandler);
router.post("/create-password", setPasswordHandler);

// Change Password Route (requires auth)
router.post(
  "/change-password",
  protect,
  asyncHandler(async (req, res) => {
    const { oldPassword, newPassword } = req.body;
    if (!newPassword || String(newPassword).trim().length < 4) {
      return res.status(400).json({
        success: false,
        message: "New password must be at least 4 characters long",
      });
    }

    const user = await User.findById(req.user.id).select("+password");
    if (user.password) {
      if (!oldPassword) {
        return res.status(400).json({
          success: false,
          message: "Current password is required",
        });
      }
      const isMatch = await bcrypt.compare(
        String(oldPassword).trim(),
        user.password,
      );
      if (!isMatch) {
        return res.status(400).json({
          success: false,
          message: "Incorrect current password",
        });
      }
    }

    user.password = await bcrypt.hash(String(newPassword).trim(), 10);
    await user.save();
    ok(res, null, "Password changed successfully");
  }),
);
async function issueOtpForPhone(phone) {
  const code = String(Math.floor(Math.random() * 10 ** digits)).padStart(
    digits,
    "0",
  );
  await Otp.deleteMany({ phone });
  await Otp.create({
    phone,
    codeHash: await bcrypt.hash(code, 10),
    expiresAt: new Date(
      Date.now() + Number(process.env.OTP_EXPIRY_MINUTES || 5) * 60000,
    ),
  });

  const provider = (process.env.OTP_PROVIDER || "sms").toLowerCase();
  let smsSent = false;

  if (provider !== "mock") {
    const smsResult = await sendOtpSms(phone, code);
    if (!smsResult.success) {
      return {
        sent: false,
        status: 502,
        message: smsResult.error || "Failed to send SMS OTP. Please try again.",
      };
    }
    smsSent = true;
  }

  return {
    sent: true,
    data: {
      phone,
      expiresInMinutes: Number(process.env.OTP_EXPIRY_MINUTES || 5),
      ...(provider === "mock" || process.env.NODE_ENV === "development"
        ? { developmentOtp: code }
        : {}),
    },
    message: smsSent ? "OTP sent to your phone via SMS" : "OTP generated",
  };
}

router.post(
  "/forgot-password",
  asyncHandler(async (req, res) => {
    const phone = String(req.body?.phone || "").trim();
    if (!/^[0-9]{10,15}$/.test(phone)) {
      return res
        .status(400)
        .json({ success: false, message: "Valid phone number required" });
    }

    const user = await User.findOne({ phone });
    if (!user) {
      return res.status(404).json({
        success: false,
        message: "User not found with this phone number",
      });
    }
    if (user.status === "blocked") {
      return res
        .status(403)
        .json({ success: false, message: "Account has been blocked" });
    }
    if (user.status === "deleted") {
      return res
        .status(401)
        .json({ success: false, message: "Account unavailable" });
    }

    const result = await issueOtpForPhone(phone);
    if (!result.sent) {
      return res
        .status(result.status)
        .json({ success: false, message: result.message });
    }
    ok(res, result.data, result.message);
  }),
);

router.post(
  "/send-otp",
  asyncHandler(async (req, res) => {
    const phone = String(req.body?.phone || "").trim();
    if (!/^[0-9]{10,15}$/.test(phone))
      return res
        .status(400)
        .json({ success: false, message: "Valid phone number required" });

    const result = await issueOtpForPhone(phone);
    if (!result.sent) {
      return res
        .status(result.status)
        .json({ success: false, message: result.message });
    }
    ok(res, result.data, result.message);
  }),
);
router.post(
  "/verify-otp",
  asyncHandler(async (req, res) => {
    const { phone, otp } = req.body;
    const record = await Otp.findOne({ phone }).sort({ createdAt: -1 });
    if (!record || record.expiresAt < Date.now() || record.attempts >= 5)
      return res
        .status(400)
        .json({ success: false, message: "OTP expired or unavailable" });
    record.attempts++;
    if (!(await bcrypt.compare(String(otp || ""), record.codeHash))) {
      await record.save();
      return res.status(400).json({ success: false, message: "Incorrect OTP" });
    }
    await record.deleteOne();
    let user = await User.findOneAndUpdate(
      { phone },
      { phone },
      { new: true, upsert: true, setDefaultsOnInsert: true },
    );
    ok(res, { token: signToken(user.id), user }, "Login successful");
  }),
);
router.post("/resend-otp", (req, res) =>
  res
    .status(501)
    .json({ success: false, message: "Call /send-otp to generate a new OTP" }),
);
router.post("/logout", protect, (req, res) =>
  ok(res, null, "Logged out. Remove the JWT on client."),
);
router.get("/me", protect, (req, res) => ok(res, req.user));
module.exports = router;
