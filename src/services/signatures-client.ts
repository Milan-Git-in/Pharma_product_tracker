import type { ApiResponse, ESignMeaning, Signature } from "@/domain/types";
import { apiMutation, apiRequest } from "./http-client";

export type SignRouteStatus = {
  steps: Array<{
    order: number;
    meaning: ESignMeaning;
    role: string;
    required: boolean;
    signed: boolean;
    signerName?: string;
    signedAt?: string;
  }>;
  complete: boolean;
};

export type BinderSignaturesResponse = {
  signatures: Signature[];
  route: SignRouteStatus;
};

export type PendingSignatureItem = {
  binderId: string;
  productName: string;
  strength: string;
  lotNo: string;
  batchNo: string;
  stageName: string;
  createdAt: string;
  locked: boolean;
  route: SignRouteStatus;
};

export const signaturesClient = {
  getPendingSignatures(): Promise<ApiResponse<{ items: PendingSignatureItem[]; generatedAt: string }>> {
    return apiRequest<{ items: PendingSignatureItem[]; generatedAt: string }>(
      "/api/signatures/pending",
      undefined,
      "SIGNATURES_FAILED",
    );
  },

  getBinderSignatures(binderId: string): Promise<ApiResponse<BinderSignaturesResponse>> {
    return apiRequest<BinderSignaturesResponse>(
      `/api/binders/${encodeURIComponent(binderId)}/signatures`,
      undefined,
      "SIGNATURES_FAILED",
    );
  },

  signBinder(
    binderId: string,
    meaning: ESignMeaning,
    password: string,
  ): Promise<ApiResponse<{ signature: Signature; route: SignRouteStatus }>> {
    return apiMutation(
      "POST",
      `/api/binders/${encodeURIComponent(binderId)}/sign`,
      { meaning, password },
      "SIGN_FAILED",
    );
  },
};
