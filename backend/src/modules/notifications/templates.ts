import type { NotificationType } from './services';
import { config } from '../../config';

/** Notification copy is deliberately identifier-free: clinical context stays
 * behind the authenticated application, never in an inbox or lock screen. */
export const notificationTemplates: Record<NotificationType, { subject: string; text: string; html: string }> = {
  booking_confirmed: {
    subject: 'DocForum: appointment update',
    text: `Your DocForum appointment was updated. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>Your DocForum appointment was updated.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  new_booking: {
    subject: 'DocForum: appointment update',
    text: `Your DocForum appointment list was updated. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>Your DocForum appointment list was updated.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  referral_created: {
    subject: 'DocForum: care update',
    text: `Your DocForum care thread was updated. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>Your DocForum care thread was updated.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  referral_updated: {
    subject: 'DocForum: care update',
    text: `Your DocForum care thread was updated. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>Your DocForum care thread was updated.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  order_ready: {
    subject: 'DocForum: order update',
    text: `A DocForum order is ready for your next step. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>A DocForum order is ready for your next step.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  results_available: {
    subject: 'DocForum: results update',
    text: `New DocForum results are available. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>New DocForum results are available.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  lab_result_abnormal: {
    subject: 'DocForum: results update',
    text: `A DocForum result needs your attention. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>A DocForum result needs your attention.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  payment_refunded: {
    subject: 'DocForum: payment update',
    text: `A DocForum payment was refunded. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>A DocForum payment was refunded.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
  consultation_message: {
    subject: 'DocForum: message update',
    text: `You have a new DocForum message. Sign in to view details at ${config.appBaseUrl}`,
    html: `<!doctype html><html lang="en"><head><meta charset="utf-8"></head><body><p>You have a new DocForum message.</p><p><a href="${config.appBaseUrl}">Sign in to view details</a></p></body></html>`,
  },
};

export function templateFor(type: NotificationType) {
  return notificationTemplates[type];
}