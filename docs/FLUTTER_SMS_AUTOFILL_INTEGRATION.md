# Flutter Google SMS Auto-Fill Integration Guide
**HumaariShaadi Matrimonial Platform**

This guide provides a complete, copy-paste-ready implementation for **1-Tap SMS OTP Auto-Fill** in Flutter using the **Google SMS User Consent API** (`smart_auth` + `pinput`).

---

## 📋 Table of Contents
1. [Why Google SMS User Consent API?](#1-why-google-sms-user-consent-api)
2. [End-to-End Architecture Flow](#2-end-to-end-architecture-flow)
3. [Dependencies (`pubspec.yaml`)](#3-dependencies-pubspecyaml)
4. [Android Configuration](#4-android-configuration)
5. [Complete Flutter Screen Implementation](#5-complete-flutter-screen-implementation)
6. [Testing & Verification](#6-testing--verification)
7. [Troubleshooting & FAQs](#7-troubleshooting--faqs)

---

## 1. Why Google SMS User Consent API?

In India, TRAI/DLT regulations mandate that SMS templates must match approved text character-by-character. 

| Feature | Standard SMS Retriever API | **Google SMS User Consent API (Recommended)** |
| :--- | :--- | :--- |
| **User Experience** | Fully silent (no popup) | **Google native bottom sheet popup: "Allow to read code? [Allow]" (1-tap)** |
| **SMS Requirement** | Requires 11-char Google App Hash in SMS | **Works with ANY existing DLT SMS template** |
| **Backend Changes** | Needs app hash appended in backend | **ZERO backend changes required** |
| **DLT Re-approval** | Mandatory new DLT template approval | **ZERO DLT re-approval needed** |
| **Play Store Policy** | Safe (no permissions) | **Safe (no dangerous SMS permissions needed)** |

> **Current Backend Template:** `"Dear Customer Your verification code is {otp} Regards Rohi"` works straight out of the box with User Consent API!

---

## 2. End-to-End Architecture Flow

```
+-----------------------------------------------------------------------------------+
|                                FLUTTER MOBILE APP                                 |
+-----------------------------------------------------------------------------------+
       │
       │ 1. User enters 10-digit phone number
       ▼
+------------------------------------------+
|  POST /api/v1/auth/send-otp              |
+------------------------------------------+
       │
       │ 2. Backend generates 6-digit OTP & calls Deus Creation SMS Gateway
       ▼
+------------------------------------------+
|  Deus Creation SMS Gateway               | ──► [Telecom Network / DLT]
+------------------------------------------+               │
                                                           │ 3. SMS arrives at user phone
                                                           ▼
+-----------------------------------------------------------------------------------+
|                        GOOGLE PLAY SERVICES (ON DEVICE)                           |
|  - Detects incoming SMS with verification code                                    |
|  - Displays native Google Consent Bottom Sheet:                                   |
|    "Allow HumaariShaadi to read verification code 123456? [Allow]"                |
+-----------------------------------------------------------------------------------+
       │
       │ 4. User taps [Allow] (1-Tap)
       ▼
+-----------------------------------------------------------------------------------+
|                        FLUTTER Pinput FIELD                                       |
|  - SmartAuth extracts "123456"                                                    |
|  - Controller auto-fills all 6 boxes                                              |
|  - Automatically triggers POST /api/v1/auth/verify-otp                            |
|  - Logs user in & navigates to Home / Onboarding                                  |
+-----------------------------------------------------------------------------------+
```

---

## 3. Dependencies (`pubspec.yaml`)

Add `pinput` (modern pin input widget) and `smart_auth` (official Google SMS User Consent API client) to your Flutter `pubspec.yaml`:

```yaml
dependencies:
  flutter:
    sdk: flutter

  # UI for 6-digit OTP PIN input
  pinput: ^5.0.0

  # Google SMS User Consent API client
  smart_auth: ^2.0.0

  # HTTP client for backend REST API calls
  http: ^1.2.2
```

Run in terminal:
```bash
flutter pub get
```

---

## 4. Android Configuration

### 1. `android/app/build.gradle`
Make sure `minSdkVersion` is at least **21**:

```groovy
android {
    defaultConfig {
        minSdkVersion 21
        targetSdkVersion 34
    }
}
```

### 2. `AndroidManifest.xml`
> **Important:** You do **NOT** need `READ_SMS` or `RECEIVE_SMS` permissions! The Google SMS User Consent API handles security through Google Play Services, protecting user privacy and avoiding Google Play Store permission declaration forms.

---

## 5. Complete Flutter Screen Implementation

Create `lib/screens/otp_verification_screen.dart`:

```dart
import 'dart:async';
import 'dart:convert';
import 'package:flutter/material.dart';
import 'package:http/http.dart' as http;
import 'package:pinput/pinput.dart';
import 'package:smart_auth/smart_auth.dart';

class OtpVerificationScreen extends StatefulWidget {
  final String phone;
  final String baseUrl; // e.g. "https://your-api-domain.com"

  const OtpVerificationScreen({
    super.key,
    required this.phone,
    this.baseUrl = "https://bouncy-ember-enlisted.ngrok-free.dev",
  });

  @override
  State<OtpVerificationScreen> createState() => _OtpVerificationScreenState();
}

class _OtpVerificationScreenState extends State<OtpVerificationScreen> {
  late final TextEditingController _pinController;
  late final FocusNode _focusNode;
  final SmartAuth _smartAuth = SmartAuth();

  bool _isLoading = false;
  String? _errorMessage;
  int _resendCountdown = 30;
  Timer? _timer;

  @override
  void initState() {
    super.initState();
    _pinController = TextEditingController();
    _focusNode = FocusNode();

    // 1. Start countdown timer for resend OTP
    _startResendTimer();

    // 2. Start listening for incoming SMS via Google SMS User Consent API
    _listenForSmsOtp();
  }

  /// Listen for SMS using Google Play Services User Consent API
  Future<void> _listenForSmsOtp() async {
    try {
      final res = await _smartAuth.getSmsCode(
        useUserConsentApi: true, // Triggers Google native 1-tap bottom sheet
      );

      if (res.code != null && mounted) {
        setState(() {
          _pinController.text = res.code!;
        });

        // Auto-submit OTP once filled
        _verifyOtp(res.code!);
      }
    } catch (e) {
      debugPrint("[SmartAuth] Listener error or cancelled: $e");
    }
  }

  void _startResendTimer() {
    setState(() => _resendCountdown = 30);
    _timer?.cancel();
    _timer = Timer.periodic(const Duration(seconds: 1), (timer) {
      if (_resendCountdown > 0) {
        if (mounted) setState(() => _resendCountdown--);
      } else {
        timer.cancel();
      }
    });
  }

  /// Verify OTP with HumaariShaadi Backend
  Future<void> _verifyOtp(String otp) async {
    if (otp.length != 6) return;

    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final url = Uri.parse("${widget.baseUrl}/api/v1/auth/verify-otp");
      final response = await http.post(
        url,
        headers: {"Content-Type": "application/json"},
        body: jsonEncode({
          "phone": widget.phone,
          "otp": otp,
        }),
      );

      final data = jsonDecode(response.body);

      if (response.statusCode == 200 && data["success"] == true) {
        final token = data["data"]["token"];
        final user = data["data"]["user"];

        if (!mounted) return;
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text("Login successful! Welcome to HumaariShaadi")),
        );

        // TODO: Save JWT token to SecureStorage & Navigate to Home / Onboarding
        // Navigator.pushReplacementNamed(context, '/home');
      } else {
        setState(() {
          _errorMessage = data["message"] ?? "Invalid OTP entered";
        });
        _pinController.clear();
      }
    } catch (e) {
      setState(() {
        _errorMessage = "Network error: Unable to verify OTP";
      });
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  /// Resend OTP
  Future<void> _resendOtp() async {
    if (_resendCountdown > 0) return;

    setState(() {
      _isLoading = true;
      _errorMessage = null;
    });

    try {
      final url = Uri.parse("${widget.baseUrl}/api/v1/auth/send-otp");
      final response = await http.post(
        url,
        headers: {"Content-Type": "application/json"},
        body: jsonEncode({"phone": widget.phone}),
      );

      final data = jsonDecode(response.body);

      if (response.statusCode == 200 && data["success"] == true) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text("New OTP sent to your phone")),
        );
        _startResendTimer();
        // Re-listen for the new SMS
        _listenForSmsOtp();
      } else {
        setState(() {
          _errorMessage = data["message"] ?? "Failed to resend OTP";
        });
      }
    } catch (e) {
      setState(() => _errorMessage = "Network error: Unable to resend OTP");
    } finally {
      if (mounted) setState(() => _isLoading = false);
    }
  }

  @override
  void dispose() {
    _timer?.cancel();
    _smartAuth.removeSmsListener();
    _pinController.dispose();
    _focusNode.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    // Custom theme styling for Pinput boxes
    final defaultPinTheme = PinTheme(
      width: 50,
      height: 56,
      textStyle: const TextStyle(
        fontSize: 22,
        fontWeight: FontWeight.bold,
        color: Colors.black87,
      ),
      decoration: BoxDecoration(
        color: Colors.grey.shade100,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: Colors.grey.shade300),
      ),
    );

    final focusedPinTheme = defaultPinTheme.copyWith(
      decoration: defaultPinTheme.decoration!.copyWith(
        border: Border.all(color: Theme.of(context).primaryColor, width: 2),
      ),
    );

    final errorPinTheme = defaultPinTheme.copyWith(
      decoration: defaultPinTheme.decoration!.copyWith(
        border: Border.all(color: Colors.redAccent, width: 2),
      ),
    );

    return Scaffold(
      appBar: AppBar(
        title: const Text("Verify OTP"),
        elevation: 0,
      ),
      body: SafeArea(
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 24.0, vertical: 20),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.center,
            children: [
              const SizedBox(height: 20),
              const Icon(Icons.mark_email_read_outlined, size: 70, color: Colors.deepPurple),
              const SizedBox(height: 24),
              const Text(
                "Verification Code",
                style: TextStyle(fontSize: 24, fontWeight: FontWeight.bold),
              ),
              const SizedBox(height: 10),
              Text(
                "We have sent a 6-digit verification code to\n+91 ${widget.phone}",
                textAlign: TextAlign.center,
                style: TextStyle(fontSize: 14, color: Colors.grey.shade600),
              ),
              const SizedBox(height: 36),

              // PINPUT 6-DIGIT FIELD WITH GOOGLE AUTO-FILL
              Pinput(
                length: 6,
                controller: _pinController,
                focusNode: _focusNode,
                defaultPinTheme: defaultPinTheme,
                focusedPinTheme: focusedPinTheme,
                errorPinTheme: errorPinTheme,
                autofocus: true,
                pinputAutovalidateMode: PinputAutovalidateMode.onSubmit,
                onCompleted: (pin) => _verifyOtp(pin),
              ),

              if (_errorMessage != null) ...[
                const SizedBox(height: 14),
                Text(
                  _errorMessage!,
                  style: const TextStyle(color: Colors.red, fontSize: 13),
                ),
              ],

              const SizedBox(height: 30),

              // VERIFY BUTTON
              SizedBox(
                width: double.infinity,
                height: 50,
                child: ElevatedButton(
                  style: ElevatedButton.styleFrom(
                    backgroundColor: Colors.deepPurple,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(12),
                    ),
                  ),
                  onPressed: _isLoading
                      ? null
                      : () => _verifyOtp(_pinController.text),
                  child: _isLoading
                      ? const SizedBox(
                          height: 20,
                          width: 20,
                          child: CircularProgressIndicator(color: Colors.white, strokeWidth: 2),
                        )
                      : const Text(
                          "Verify & Proceed",
                          style: TextStyle(fontSize: 16, fontWeight: FontWeight.w600, color: Colors.white),
                        ),
                ),
              ),

              const Spacer(),

              // RESEND TIMER / BUTTON
              Row(
                mainAxisAlignment: MainAxisAlignment.center,
                children: [
                  Text(
                    "Didn't receive code? ",
                    style: TextStyle(color: Colors.grey.shade600),
                  ),
                  _resendCountdown > 0
                      ? Text(
                          "Resend in ${_resendCountdown}s",
                          style: const TextStyle(
                            fontWeight: FontWeight.bold,
                            color: Colors.deepPurple,
                          ),
                        )
                      : TextButton(
                          onPressed: _isLoading ? null : _resendOtp,
                          child: const Text(
                            "Resend Now",
                            style: TextStyle(
                              fontWeight: FontWeight.bold,
                              color: Colors.deepPurple,
                            ),
                          ),
                        ),
                ],
              ),
              const SizedBox(height: 16),
            ],
          ),
        ),
      ),
    );
  }
}
```

---

## 6. Testing & Verification

1. **Run the App on a Real Android Device:**
   Google Play Services are required for the SMS User Consent API. Run the app on an Android phone containing the SIM card that will receive the SMS:
   ```bash
   flutter run -d <device-id>
   ```
2. **Enter Phone Number & Hit Send OTP:**
   The backend dispatches real SMS through Deus Creation Gateway.
3. **Google Prompt Pops Up:**
   Within 3-5 seconds of SMS arrival, Google Play Services detects the SMS and presents a native dialog:
   ```
   +-------------------------------------------------+
   | HumaariShaadi wants to read verification code:  |
   |                                                 |
   |                   [ 491820 ]                    |
   |                                                 |
   |         [Cancel]                 [Allow]        |
   +-------------------------------------------------+
   ```
4. **Tap [Allow]:**
   The 6 boxes are instantly filled and submitted to `/api/v1/auth/verify-otp`.

---

## 7. Troubleshooting & FAQs

### Q1: Does this work on iOS?
On iOS, Apple provides native SMS autofill automatically via `textContentType: TextContentType.oneTimeCode`. iOS extracts codes from messages containing keywords like `"code"` or `"verification"` without needing any third-party library or consent API.

### Q2: What if the user cancels or closes the Google dialog?
If the user cancels the Google prompt, `SmartAuth` simply returns `null` or catches cancellation. The user can still manually type the 6 digits into the `Pinput` field with standard keyboard input.

### Q3: What is the SMS timeout?
Google Play Services listens for SMS for up to **5 minutes** after `getSmsCode()` is called. If no SMS arrives, the listener times out safely without crashing.

### Q4: Do we need Google Play Console SHA-256 for User Consent API?
**No.** Google Play Console SHA-256 certificate hash is only needed for the *SMS Retriever API* (silent auto-fill). The **User Consent API** works with any certified Android phone running Google Play Services without registering hash keys.

