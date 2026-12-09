/**
 * DTOs para o sistema de notificações por email
 * Organização por categoria: Appointments, Proposals, Contracts
 */

import { ProductCurrency } from '@prisma/client';

// ============================================================================
// APPOINTMENT NOTIFICATIONS
// ============================================================================

export interface AppointmentConfirmedEmailDto {
  clientEmail: string;
  clientName: string;
  specialistName: string;
  appointmentDate: Date;
  productDetails: string;
  processId: string;
}

export interface AppointmentCreatedEmailDto {
  specialistEmail: string;
  specialistName: string;
  clientName: string;
  appointmentDate: Date;
  productDetails: string;
  processId: string;
}

export interface AppointmentRescheduledEmailDto {
  clientEmail: string;
  clientName: string;
  specialistName: string;
  previousAppointmentDate: Date;
  appointmentDate: Date;
  productDetails: string;
  processId: string;
}

export interface AppointmentCancelledEmailDto {
  recipientEmail: string;
  recipientName: string;
  cancellerName: string;
  wasClient: boolean;
  appointmentDate: Date;
  productDetails: string;
}

export interface MeetingStartedEmailDto {
  clientEmail: string;
  clientName: string;
  specialistName: string;
  processId: string;
  platformMeetingUrl: string;
  meetingLink?: string;
  // Consultor que gerencia o cliente — recebe cópia quando presente
  consultantEmail?: string;
  consultantName?: string;
}

export interface MeetingAdvancedEmailDto {
  clientEmail: string;
  clientName: string;
  specialistName: string;
  processId: string;
  platformMeetingUrl: string;
  meetingLink?: string;
  // Consultor que gerencia o cliente — recebe cópia quando presente
  consultantEmail?: string;
  consultantName?: string;
}

export interface MeetingReminderEmailDto {
  recipientEmail: string;
  recipientName: string;
  counterpartName: string;
  appointmentDate: Date;
  processId: string;
  isStartingNow?: boolean;
}

// ============================================================================
// PROPOSAL NOTIFICATIONS
// ============================================================================

export interface ProposalReceivedEmailDto {
  recipientEmail: string;
  recipientName: string;
  proposerName: string;
  proposedValue: number;
  originalValue: number;
  currency: ProductCurrency;
  message?: string;
  processId: string;
}

export interface ProposalAcceptedEmailDto {
  proposerEmail: string;
  proposerName: string;
  recipientName: string;
  acceptedValue: number;
  currency: ProductCurrency;
  processId: string;
}

export interface ProposalRejectedEmailDto {
  proposerEmail: string;
  proposerName: string;
  recipientName: string;
  rejectedValue: number;
  currency: ProductCurrency;
  processId: string;
}

export interface ProcessStatusChangedEmailDto {
  recipientEmail: string;
  recipientName: string;
  processId: string;
  previousStatus?: string;
  currentStatus: string;
  changedByName?: string;
  productDetails?: string;
  reason?: string;
}

// ============================================================================
// CONTRACT NOTIFICATIONS
// ============================================================================

export interface ContractSignedEmailDto {
  buyerEmail: string;
  buyerName: string;
  sellerEmail?: string;
  sellerName?: string;
  contractId: string;
  vehicleModel: string;
  finalPrice: number;
  currency?: ProductCurrency | null;
  signedPdfUrl?: string;
}

export interface ContractGeneratedEmailDto {
  buyerEmail: string;
  buyerName: string;
  sellerEmail?: string;
  sellerName?: string;
  contractId: string;
  vehicleDetails: string;
  processId: string;
}

export interface ContractSentEmailDto {
  buyerEmail: string;
  buyerName: string;
  sellerEmail?: string;
  sellerName?: string;
  docusignLink: string;
  contractId: string;
}

export interface ContractStatusChangedEmailDto {
  specialistEmail: string;
  specialistName: string;
  clientEmail: string;
  clientName: string;
  declinedBy?: string;
  contractId: string;
  vehicleDetails: string;
}

// ============================================================================
// ADVISOR NOTIFICATIONS
// ============================================================================

export interface AdvisorInviteEmailDto {
  advisorEmail: string;
  customerName: string;
  acceptUrl: string;
}

export interface PasswordResetEmailDto {
  email: string;
  name: string;
  resetToken: string;
  expiresInMinutes: number;
}

export interface WelcomeEmailDto {
  email: string;
  name: string;
  surname?: string | null;
  role: string;
}
