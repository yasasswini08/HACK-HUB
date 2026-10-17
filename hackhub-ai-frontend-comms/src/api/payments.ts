import apiClient from "./client";
import type { Payment } from "@/types";

export interface CreateOrderResponse {
  success: boolean;
  orderId: string;
  order_id?: string;
  amount: number;
  currency: string;
  keyId: string;
  key_id?: string;
  paymentId: string;
  receipt?: string;
}

export interface VerifyPaymentPayload {
  hackathonId?: string;
  paymentId?: string;
  razorpayOrderId?: string;
  razorpay_order_id?: string;
  razorpayPaymentId: string;
  razorpay_payment_id?: string;
  razorpaySignature?: string;
  razorpay_signature?: string;
}

export interface StandardCreateOrderPayload {
  amount: number; // in paise (e.g. 50000 for ₹500)
  currency?: string;
  receipt?: string;
  notes?: Record<string, string>;
  hackathonId?: string;
}

export interface StandardCreateOrderResponse {
  success: boolean;
  order_id: string;
  orderId?: string;
  amount: number;
  currency: string;
  key_id: string;
  keyId?: string;
  receipt?: string;
  paymentId?: string;
}

export interface StandardVerifyPaymentPayload {
  order_id?: string;
  razorpay_order_id?: string;
  razorpayOrderId?: string;
  razorpay_payment_id?: string;
  razorpayPaymentId?: string;
  razorpay_signature?: string;
  razorpaySignature?: string;
  hackathonId?: string;
  paymentId?: string;
}

export interface StandardVerifyPaymentResponse {
  success: boolean;
  message: string;
  order_id: string;
  payment_id: string;
  record_id?: string;
}

export const paymentsApi = {
  // Hackathon-specific registration checkout
  createOrder: (hackathonId: string) =>
    apiClient
      .post<CreateOrderResponse>("/payments/create-order", { hackathonId })
      .then((r) => r.data),

  verifyOnline: (payload: VerifyPaymentPayload) =>
    apiClient
      .post<{ success: boolean; message: string; payment: Payment }>("/payments/verify", payload)
      .then((r) => r.data),

  getStatus: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; payment: Payment | null }>(`/payments/${hackathonId}/status`)
      .then((r) => r.data),

  getAll: (hackathonId: string) =>
    apiClient
      .get<{ success: boolean; count: number; payments: Payment[] }>(`/payments/${hackathonId}/all`)
      .then((r) => r.data),

  // Razorpay Standard Web Checkout
  createStandardOrder: (payload: StandardCreateOrderPayload) =>
    apiClient
      .post<StandardCreateOrderResponse>("/create-order", payload)
      .then((r) => r.data),

  verifyStandardPayment: (payload: StandardVerifyPaymentPayload) =>
    apiClient
      .post<StandardVerifyPaymentResponse>("/verify-payment", payload)
      .then((r) => r.data),
};
