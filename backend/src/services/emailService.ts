import nodemailer from 'nodemailer';
import { env } from '../config/env.js';

export interface EmailSendResult {
  configured: boolean;
  sent: boolean;
  reason?: string;
}

function createTransporter() {
  if (env.email.provider !== 'smtp' || !env.email.host || !env.email.user || !env.email.pass) {
    return null;
  }
  return nodemailer.createTransport({
    host: env.email.host,
    port: env.email.port,
    secure: env.email.secure,
    auth: {
      user: env.email.user,
      pass: env.email.pass
    }
  });
}

export async function sendEmail(params: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<EmailSendResult> {
  const transporter = createTransporter();
  if (!transporter) {
    return {
      configured: false,
      sent: false,
      reason: 'SMTP email provider is not configured on this server.'
    };
  }

  try {
    await transporter.sendMail({
      from: env.email.from,
      to: params.to,
      subject: params.subject,
      text: params.text,
      html: params.html
    });
    return { configured: true, sent: true };
  } catch (err) {
    console.error('[emailService] Failed to send email:', err);
    return {
      configured: true,
      sent: false,
      reason: 'Email delivery failed.'
    };
  }
}

export async function sendVerificationEmail(to: string, fullName: string, token: string) {
  const verifyUrl = `${env.frontendUrl}/verify-email?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Verify your MediSphere account',
    text: `Hello ${fullName},\n\nPlease verify your MediSphere email address using this link:\n${verifyUrl}\n\nThis link expires in 24 hours.`,
    html: `<p>Hello ${fullName},</p><p>Please verify your MediSphere email address by clicking below:</p><p><a href="${verifyUrl}">Verify Email Address</a></p><p>This link expires in 24 hours.</p>`
  });
}

export async function sendPasswordResetEmail(to: string, fullName: string, token: string) {
  const resetUrl = `${env.frontendUrl}/reset-password?token=${encodeURIComponent(token)}`;
  return sendEmail({
    to,
    subject: 'Reset your MediSphere password',
    text: `Hello ${fullName},\n\nReset your MediSphere password using this link:\n${resetUrl}\n\nThis link expires in 1 hour.`,
    html: `<p>Hello ${fullName},</p><p>Reset your MediSphere password by clicking below:</p><p><a href="${resetUrl}">Reset Password</a></p><p>This link expires in 1 hour.</p>`
  });
}
