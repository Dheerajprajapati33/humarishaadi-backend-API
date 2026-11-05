/**
 * SMS Gateway Service
 * Provider: Deus Creation SMS Panel
 */

const SMS_API_URL = process.env.SMS_API_URL || "http://sms.deuscreation.com/sms-panel/api/http/index.php";
const SMS_USERNAME = process.env.SMS_USERNAME || "Duesdemo";
const SMS_API_KEY = process.env.SMS_API_KEY || "56AD4-D6950";
const SMS_SENDER = process.env.SMS_SENDER || "ROHIPA";
const SMS_ROUTE = process.env.SMS_ROUTE || "OTP";
const SMS_TEMPLATE_ID = process.env.SMS_TEMPLATE_ID || "1707165538475778811";

/**
 * Format & sanitize phone number to 10 digits
 * @param {string} phone
 * @returns {string} 10-digit phone number
 */
function sanitizePhoneNumber(phone) {
  if (!phone) return "";
  const cleaned = String(phone).replace(/\D/g, "");
  // If number starts with 91 and has 12 digits, extract last 10 digits
  if (cleaned.length === 12 && cleaned.startsWith("91")) {
    return cleaned.slice(2);
  }
  // Otherwise return last 10 digits
  return cleaned.slice(-10);
}

/**
 * Send OTP SMS via Deus Creation Gateway
 * @param {string} phone - Recipient mobile number
 * @param {string} otp - OTP code (e.g. 6-digit)
 * @returns {Promise<{success: boolean, data?: any, error?: string}>}
 */
async function sendOtpSms(phone, otp) {
  const mobile = sanitizePhoneNumber(phone);
  if (!mobile || mobile.length !== 10) {
    console.error(`[SmsService] Invalid mobile number: "${phone}"`);
    return { success: false, error: "Invalid 10-digit phone number" };
  }

  // Exact DLT approved template: "Dear Customer Your verification code is {otp} Regards Rohi"
  const message = `Dear Customer Your verification code is ${otp} Regards Rohi`;

  const payload = new URLSearchParams({
    username: SMS_USERNAME,
    apikey: SMS_API_KEY,
    apirequest: "Text",
    sender: SMS_SENDER,
    mobile: mobile,
    message: message,
    route: SMS_ROUTE,
    TemplateID: SMS_TEMPLATE_ID,
    format: "JSON",
  });

  try {
    const response = await fetch(SMS_API_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body: payload.toString(),
    });

    const rawText = await response.text();
    let result = null;
    try {
      result = JSON.parse(rawText);
    } catch {
      result = { raw: rawText };
    }

    if (result && (result.status === "success" || result.status === "1" || result.status === 1)) {
      console.log(`[SmsService] OTP sent successfully to ${mobile}. Message ID:`, result["message-id"] || result.msgid || "N/A");
      return { success: true, data: result };
    } else {
      console.warn(`[SmsService] SMS gateway returned non-success for ${mobile}:`, result);
      return { success: false, error: result?.message || result?.description || "Gateway error", data: result };
    }
  } catch (error) {
    console.error(`[SmsService] Failed to send SMS to ${mobile}:`, error.message);
    return { success: false, error: error.message };
  }
}

module.exports = {
  sendOtpSms,
  sanitizePhoneNumber,
};

