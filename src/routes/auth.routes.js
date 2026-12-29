const router = require("express").Router();
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const User = require("../models/User");
const { signToken, ok } = require("../utils/token");
const asyncHandler = require("../utils/asyncHandler");
const { protect } = require("../middleware/auth");
const { getAuthInstance } = require("../config/firebase");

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
      message:
        "Password not set for this account. Please set a password first.",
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

// Register / Phone Session Route (for client-side OTP verified registration)
const registerHandler = asyncHandler(async (req, res) => {
  const clientSecret = process.env.APP_CLIENT_SECRET;
  if (clientSecret && req.headers["x-app-key"] !== clientSecret) {
    return res.status(403).json({
      success: false,
      message: "Unauthorized client application",
    });
  }

  const rawPhone = String(req.body?.phone || "").trim();
  const digits = rawPhone.replace(/\D/g, "");
  const phone =
    digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;

  if (!/^[0-9]{10,15}$/.test(phone)) {
    return res.status(400).json({
      success: false,
      message: "Valid phone number required",
    });
  }

  const { password } = req.body || {};
  if (password !== undefined && String(password).trim().length < 4) {
    return res.status(400).json({
      success: false,
      message: "Password must be at least 4 characters long",
    });
  }

  const candidates = [...new Set([phone, digits, rawPhone].filter(Boolean))];
  let user = await User.findOne({ phone: { $in: candidates } }).select(
    "+password",
  );

  if (user) {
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
    if (user.password) {
      return res.status(409).json({
        success: false,
        message:
          "Account already registered with this phone number. Please login with your password.",
      });
    }
  } else {
    user = new User({ phone });
  }

  if (password !== undefined) {
    user.password = await bcrypt.hash(String(password).trim(), 10);
  }
  await user.save();

  const token = signToken(user.id);
  user.password = undefined;

  ok(res, { token, user }, "Registration successful", 201);
});

router.post("/register", registerHandler);
router.post("/signup", registerHandler);
router.post("/phone-register", registerHandler);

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

// Forgot Password Account Check (frontend handles OTP)
router.post(
  "/forgot-password",
  asyncHandler(async (req, res) => {
    const rawPhone = String(req.body?.phone || "").trim();
    const digits = rawPhone.replace(/\D/g, "");
    const phone =
      digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;

    if (!/^[0-9]{10,15}$/.test(phone)) {
      return res.status(400).json({
        success: false,
        message: "Valid phone number required",
      });
    }

    const candidates = [...new Set([phone, digits, rawPhone].filter(Boolean))];
    const user = await User.findOne({ phone: { $in: candidates } });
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

    const resetToken = jwt.sign(
      { id: user.id, purpose: "password_reset" },
      process.env.JWT_SECRET,
      { expiresIn: "10m" },
    );

    ok(
      res,
      { phone: user.phone, registered: true, resetToken },
      "Account verified for password reset",
    );
  }),
);

router.post(
  "/reset-password",
  asyncHandler(async (req, res) => {
    const authHeader = String(req.headers.authorization || "");
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    const resetToken = String(
      req.body?.resetToken || req.body?.token || bearerToken || "",
    ).trim();

    if (!resetToken) {
      return res.status(401).json({
        success: false,
        message: "Reset token is required",
      });
    }

    const rawPassword = req.body?.newPassword ?? req.body?.password;
    if (!rawPassword || String(rawPassword).trim().length < 4) {
      return res.status(400).json({
        success: false,
        message: "Password must be at least 4 characters long",
      });
    }

    let payload;
    try {
      payload = jwt.verify(resetToken, process.env.JWT_SECRET);
    } catch {
      return res.status(401).json({
        success: false,
        message: "Invalid or expired reset token",
      });
    }

    if (payload?.purpose !== "password_reset" || !payload?.id) {
      return res.status(401).json({
        success: false,
        message: "Invalid reset token",
      });
    }

    const user = await User.findById(payload.id);
    if (!user || user.status === "deleted") {
      return res.status(401).json({
        success: false,
        message: "Account unavailable",
      });
    }
    if (user.status === "blocked") {
      return res.status(403).json({
        success: false,
        message: "Account has been blocked",
      });
    }

    user.password = await bcrypt.hash(String(rawPassword).trim(), 10);
    await user.save();
    ok(res, null, "Password reset successfully");
  }),
);
const normalizeFirebasePhone = (rawPhone) => {
  const digits = String(rawPhone || "").replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) {
    return digits.slice(2);
  }
  return digits;
};

const firebaseLoginHandler = asyncHandler(async (req, res) => {
  const idToken = String(req.body?.idToken || req.body?.token || "").trim();
  if (!idToken) {
    return res.status(400).json({
      success: false,
      message: "Firebase idToken is required",
    });
  }

  const firebaseAuth = getAuthInstance();
  if (!firebaseAuth) {
    return res.status(503).json({
      success: false,
      message: "Firebase authentication is not configured on server",
    });
  }

  let decodedToken;
  try {
    decodedToken = await firebaseAuth.verifyIdToken(idToken);
  } catch {
    return res.status(401).json({
      success: false,
      message: "Invalid or expired Firebase token",
    });
  }

  const rawPhone = decodedToken?.phone_number;
  if (!rawPhone) {
    return res.status(400).json({
      success: false,
      message: "Phone number not found in Firebase token",
    });
  }

  const normalizedPhone = normalizeFirebasePhone(rawPhone);
  const digitsOnly = String(rawPhone).replace(/\D/g, "");
  const candidates = [...new Set([normalizedPhone, digitsOnly, rawPhone].filter(Boolean))];

  let user = await User.findOne({ phone: { $in: candidates } });
  if (!user) {
    user = await User.create({ phone: normalizedPhone });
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

  const token = signToken(user.id);
  ok(res, { token, user }, "Login successful");
});

router.post("/firebase-login", firebaseLoginHandler);
router.post("/firebase-verify", firebaseLoginHandler);

router.post("/logout", protect, (req, res) =>
  ok(res, null, "Logged out. Remove the JWT on client."),
);
router.get("/me", protect, (req, res) => ok(res, req.user));
module.exports = router;
