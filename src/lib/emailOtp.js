import { createEmailAuth } from '../supabaseClient.js';
import { createOtpFlow } from './otpFlow.js';

export const emailOtp = createOtpFlow({ createAuth: createEmailAuth });
export const { sendRecovery, verifyEmailCode, getResendSeconds, getAttemptSeconds } = emailOtp;
