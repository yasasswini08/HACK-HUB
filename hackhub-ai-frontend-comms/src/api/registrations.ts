import apiClient from "./client";
import type { Registration } from "@/types";

export const registrationsApi = {
  register: (hackathonId: string) =>
    apiClient
      .post<{ success: boolean; message: string; registration: Registration; seatsRemaining: number }>(
        `/registrations/${hackathonId}`
      )
      .then((r) => r.data),

  withdraw: (hackathonId: string) =>
    apiClient
      .delete<{ success: boolean; message: string; registration: Registration; seatsAvailable: number }>(
        `/registrations/${hackathonId}`
      )
      .then((r) => r.data),

  getMy: () =>
    apiClient
      .get<{ success: boolean; count: number; registrations: Registration[] }>("/registrations/my")
      .then((r) => r.data),

  getForHackathon: (hackathonId: string, status?: "registered" | "withdrawn") =>
    apiClient
      .get<{
        success: boolean;
        hackathon: { title: string; registrationCount: number; maxRegistrations: number; registrationStatus: string; seatsRemaining: number };
        count: number;
        registrations: Registration[];
      }>(`/registrations/${hackathonId}`, { params: status ? { status } : {} })
      .then((r) => r.data),
};
