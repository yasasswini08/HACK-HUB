// =============================================
// HackHub AI — Notifications API
// Mirrors backend/HackHub-AI/routes/notificationRoutes.js
// =============================================
import apiClient from "./client";
import type { AppNotification } from "@/types";

export const notificationsApi = {
  list: (limit = 30) =>
    apiClient
      .get<{ success: boolean; count: number; unreadCount: number; notifications: AppNotification[] }>("/notifications", {
        params: { limit },
      })
      .then((r) => r.data),

  markRead: (id: string) =>
    apiClient.patch<{ success: boolean; notification: AppNotification }>(`/notifications/${id}/read`).then((r) => r.data),

  markAllRead: () =>
    apiClient.patch<{ success: boolean; message: string }>("/notifications/read-all").then((r) => r.data),
};
