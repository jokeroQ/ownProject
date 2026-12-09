import apiClient from './apiClient';
import type { ApiResponse } from '@/utils/types';

export interface DinnerOption {
  label: string;
  category: string;
}

export interface DinnerPlanInput {
  name: string;
  options: DinnerOption[];
}

export interface DinnerPlan extends DinnerPlanInput {
  id: string;
}

export interface DinnerSettings {
  plans: DinnerPlan[];
  activePlanId: string;
}

export async function getDinnerSettings() {
  return (await apiClient.get<ApiResponse<DinnerSettings>>('/dinner')).data.data;
}

export async function saveDinnerPlan(draft: DinnerPlanInput, id: string | null) {
  const response = id
    ? await apiClient.put<ApiResponse<DinnerSettings>>(
        `/dinner/plans/${encodeURIComponent(id)}`,
        draft,
      )
    : await apiClient.post<ApiResponse<DinnerSettings>>('/dinner/plans', draft);
  return response.data.data;
}

export async function chooseDinnerPlan(planId: string) {
  return (await apiClient.put<ApiResponse<DinnerSettings>>('/dinner/active-plan', { planId })).data
    .data;
}

export async function deleteDinnerPlan(id: string) {
  return (
    await apiClient.delete<ApiResponse<DinnerSettings>>(`/dinner/plans/${encodeURIComponent(id)}`)
  ).data.data;
}
