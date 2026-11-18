const router = require("express").Router();
const { protect } = require("../middleware/auth");
const Profile = require("../models/Profile");
const Preference = require("../models/Preference");
const { ok } = require("../utils/token");
const asyncHandler = require("../utils/asyncHandler");
router.use(protect);
router.get(
  "/status",
  asyncHandler(async (req, res) => {
    const p = await Profile.findOne({ user: req.user.id });
    ok(res, {
      completed: req.user.onboardingCompleted,
      profileExists: !!p,
      completion: p?.completion || 0,
    });
  }),
);
router.post(
  "/complete",
  asyncHandler(async (req, res) => {
    const p = await Profile.findOneAndUpdate(
      { user: req.user.id },
      { $set: { ...req.body, user: req.user.id } },
      { new: true, upsert: true, runValidators: true },
    );
    await Preference.findOneAndUpdate(
      { user: req.user.id },
      { user: req.user.id },
      { upsert: true },
    );
    req.user.onboardingCompleted = true;
    await req.user.save();
    ok(res, p, "Onboarding saved");
  }),
);

const bcrypt = require("bcryptjs");
const User = require("../models/User");
const handleOnboardingPassword = asyncHandler(async (req, res) => {
  const { password } = req.body;
  if (!password || String(password).trim().length < 4) {
    return res.status(400).json({
      success: false,
      message: "Password must be at least 4 characters long",
    });
  }
  const user = await User.findById(req.user.id);
  user.password = await bcrypt.hash(String(password).trim(), 10);
  await user.save();
  user.password = undefined;
  ok(res, { user }, "Password set successfully");
});

router.post("/password", handleOnboardingPassword);
router.post("/set-password", handleOnboardingPassword);

module.exports = router;
