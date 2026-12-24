export interface N8nUploadResponse {
  success?: boolean;
  categorizationFailed?: boolean;
  needsMoreInfo?: boolean;
  userName?: string;
  category?: string;
  message?: string;
  receiptData?: Record<string, unknown>;
}

export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
}

export interface EdgeFunctionResponse {
  choices?: Array<{
    message?: {
      content: string;
    };
  }>;
  /** Set once the assistant knows what the receipt was for. */
  category?: string | null;
  error?: string;
}
