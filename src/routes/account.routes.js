const router = require("express").Router();
const { protect } = require("../middleware/auth");
const { ok } = require("../utils/token");
const Profile = require("../models/Profile");
router.use(protect);
router.get("/settings", (req, res) =>
  ok(res, {
    phone: req.user.phone,
    language: req.user.language,
    privacy: req.user.privacy,
    status: req.user.status,
  }),
);
router.patch("/privacy", async (req, res) => {
  req.user.privacy = { ...req.user.privacy, ...req.body };
  await req.user.save();
  ok(res, req.user.privacy);
});
router.patch("/language", async (req, res) => {
  req.user.language = req.body.language;
  await req.user.save();
  ok(res, { language: req.user.language });
});
const bcrypt = require("bcryptjs");
const User = require("../models/User");
const handleAccountPassword = async (req, res) => {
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
};
router.post("/set-password", handleAccountPassword);
router.post("/password", handleAccountPassword);
router.patch("/password", handleAccountPassword);
router.put("/password", handleAccountPassword);

router.delete("/delete", async (req, res) => {
  req.user.status = "deleted";
  await req.user.save();
  await Profile.deleteOne({ user: req.user.id });
  ok(
    res,
    null,
    "Account deactivated. Define retention/anonymization policy before production.",
  );
});
module.exports = router;
