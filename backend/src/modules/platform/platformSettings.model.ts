// Platform-wide settings (one document). Platform-level: NOT tenant-scoped.
//   signupMode (PRD AUTH-10): approval = new businesses wait for the platform owner (default);
//   open = active as soon as the owner verifies their email; closed = no self-serve signup.
import { model, Schema } from 'mongoose';

export const SIGNUP_MODES = ['approval', 'open', 'closed'] as const;
export type SignupMode = (typeof SIGNUP_MODES)[number];

const platformSettingsSchema = new Schema(
  {
    key: { type: String, required: true, unique: true, default: 'platform' },
    signupMode: { type: String, enum: SIGNUP_MODES, default: 'approval', required: true },
  },
  { timestamps: true },
);

export const PlatformSettings = model('PlatformSettings', platformSettingsSchema);

/** The current signup mode; 'approval' until the owner changes it. */
export async function getSignupMode(): Promise<SignupMode> {
  const doc = await PlatformSettings.findOne({ key: 'platform' }).select('signupMode').lean();
  return doc?.signupMode ?? 'approval';
}

export async function setSignupMode(mode: SignupMode): Promise<SignupMode> {
  const doc = await PlatformSettings.findOneAndUpdate(
    { key: 'platform' },
    { $set: { signupMode: mode } },
    { upsert: true, returnDocument: 'after', runValidators: true },
  );
  return doc.signupMode;
}
