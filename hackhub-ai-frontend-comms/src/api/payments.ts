import apiClient from "./client";
import type { Payment } from "@/types";

export interface CreateOrderResponse {
  success: boolean;
  orderId: string;
  amount: number;
  currency: string;
  keyId: string;
  paymentId: string;
}

export interface VerifyPaymentPayload {
  hackathonId: string;
  paymentId: string;
  razorpayOrderId?: string;
  razorpayPaymentId: string;
  razorpaySignature?: string;
}

export const paymentsApi = {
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
};
