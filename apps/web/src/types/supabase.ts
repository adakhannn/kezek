export type Json = string | number | boolean | null | {
    [key: string]: Json | undefined;
} | Json[];
export type Database = {
    "public": {
        Tables: {
            "account_deletion_requests": {
                Row: {
                    "blocker_snapshot": NonNullable<Json>;
                    "cancelled_at": string | null;
                    "completed_at": string | null;
                    "created_at": string;
                    "preference_snapshot": NonNullable<Json>;
                    "requested_at": string;
                    "scheduled_for": string;
                    "status": string;
                    "updated_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "blocker_snapshot"?: NonNullable<Json>;
                    "cancelled_at"?: string | null;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "preference_snapshot"?: NonNullable<Json>;
                    "requested_at"?: string;
                    "scheduled_for": string;
                    "status"?: string;
                    "updated_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "blocker_snapshot"?: NonNullable<Json>;
                    "cancelled_at"?: string | null;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "preference_snapshot"?: NonNullable<Json>;
                    "requested_at"?: string;
                    "scheduled_for"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                ];
            };
            "ai_spending_alerts": {
                Row: {
                    "month": string;
                    "told_at": string;
                    "told_micro_usd": number;
                };
                ComputedFields: never;
                Insert: {
                    "month": string;
                    "told_at"?: string;
                    "told_micro_usd": number;
                };
                Update: {
                    "month"?: string;
                    "told_at"?: string;
                    "told_micro_usd"?: number;
                };
                Relationships: [
                ];
            };
            "analytics_events": {
                Row: {
                    "biz_id": string | null;
                    "booking_id": string | null;
                    "branch_id": string | null;
                    "client_id": string | null;
                    "created_at": string;
                    "event_type": string;
                    "id": string;
                    "metadata": NonNullable<Json>;
                    "session_id": string | null;
                    "source": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id"?: string | null;
                    "booking_id"?: string | null;
                    "branch_id"?: string | null;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "event_type": string;
                    "id"?: string;
                    "metadata"?: NonNullable<Json>;
                    "session_id"?: string | null;
                    "source": string;
                };
                Update: {
                    "biz_id"?: string | null;
                    "booking_id"?: string | null;
                    "branch_id"?: string | null;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "event_type"?: string;
                    "id"?: string;
                    "metadata"?: NonNullable<Json>;
                    "session_id"?: string | null;
                    "source"?: string;
                };
                Relationships: [
                ];
            };
            "api_request_metrics": {
                Row: {
                    "biz_id": string | null;
                    "created_at": string;
                    "duration_ms": number;
                    "endpoint": string;
                    "error_message": string | null;
                    "error_type": string | null;
                    "id": string;
                    "ip_address": unknown;
                    "metadata": Json | null;
                    "method": string;
                    "request_size_bytes": number | null;
                    "response_size_bytes": number | null;
                    "staff_id": string | null;
                    "status_code": number;
                    "user_agent": string | null;
                    "user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id"?: string | null;
                    "created_at"?: string;
                    "duration_ms": number;
                    "endpoint": string;
                    "error_message"?: string | null;
                    "error_type"?: string | null;
                    "id"?: string;
                    "ip_address"?: unknown;
                    "metadata"?: Json | null;
                    "method"?: string;
                    "request_size_bytes"?: number | null;
                    "response_size_bytes"?: number | null;
                    "staff_id"?: string | null;
                    "status_code": number;
                    "user_agent"?: string | null;
                    "user_id"?: string | null;
                };
                Update: {
                    "biz_id"?: string | null;
                    "created_at"?: string;
                    "duration_ms"?: number;
                    "endpoint"?: string;
                    "error_message"?: string | null;
                    "error_type"?: string | null;
                    "id"?: string;
                    "ip_address"?: unknown;
                    "metadata"?: Json | null;
                    "method"?: string;
                    "request_size_bytes"?: number | null;
                    "response_size_bytes"?: number | null;
                    "staff_id"?: string | null;
                    "status_code"?: number;
                    "user_agent"?: string | null;
                    "user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "api_request_metrics_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "api_request_metrics_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "api_request_metrics_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "application_moderation_actions": {
                Row: {
                    "action": string;
                    "actor_user_id": string | null;
                    "application_id": string;
                    "application_kind": string;
                    "biz_id": string | null;
                    "blocked_until": string | null;
                    "created_at": string;
                    "id": string;
                    "metadata": NonNullable<Json>;
                    "reason": string | null;
                    "target_user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor_user_id"?: string | null;
                    "application_id": string;
                    "application_kind": string;
                    "biz_id"?: string | null;
                    "blocked_until"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "metadata"?: NonNullable<Json>;
                    "reason"?: string | null;
                    "target_user_id"?: string | null;
                };
                Update: {
                    "action"?: string;
                    "actor_user_id"?: string | null;
                    "application_id"?: string;
                    "application_kind"?: string;
                    "biz_id"?: string | null;
                    "blocked_until"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "metadata"?: NonNullable<Json>;
                    "reason"?: string | null;
                    "target_user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "application_moderation_actions_actor_user_id_fkey";
                        columns: [
                            "actor_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "application_moderation_actions_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "application_moderation_actions_target_user_id_fkey";
                        columns: [
                            "target_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "application_submission_blocks": {
                Row: {
                    "application_kind": string;
                    "biz_id": string | null;
                    "blocked_until": string;
                    "created_at": string;
                    "created_by": string | null;
                    "id": string;
                    "reason": string | null;
                    "released_at": string | null;
                    "released_by": string | null;
                    "subject_phone": string | null;
                    "subject_user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "application_kind": string;
                    "biz_id"?: string | null;
                    "blocked_until": string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "id"?: string;
                    "reason"?: string | null;
                    "released_at"?: string | null;
                    "released_by"?: string | null;
                    "subject_phone"?: string | null;
                    "subject_user_id"?: string | null;
                };
                Update: {
                    "application_kind"?: string;
                    "biz_id"?: string | null;
                    "blocked_until"?: string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "id"?: string;
                    "reason"?: string | null;
                    "released_at"?: string | null;
                    "released_by"?: string | null;
                    "subject_phone"?: string | null;
                    "subject_user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "application_submission_blocks_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "application_submission_blocks_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "application_submission_blocks_released_by_fkey";
                        columns: [
                            "released_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "application_submission_blocks_subject_user_id_fkey";
                        columns: [
                            "subject_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "assistant_booking_drafts": {
                Row: {
                    "actor_id": string | null;
                    "biz_id": string;
                    "booking_id": string | null;
                    "claimed_at": string | null;
                    "contact": Json | null;
                    "created_at": string;
                    "expires_at": string;
                    "finished_at": string | null;
                    "guest_hash": string | null;
                    "id": string;
                    "kind": string;
                    "payload": NonNullable<Json>;
                    "status": string;
                    "summary": NonNullable<Json>;
                };
                ComputedFields: never;
                Insert: {
                    "actor_id"?: string | null;
                    "biz_id": string;
                    "booking_id"?: string | null;
                    "claimed_at"?: string | null;
                    "contact"?: Json | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "finished_at"?: string | null;
                    "guest_hash"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "payload": NonNullable<Json>;
                    "status"?: string;
                    "summary": NonNullable<Json>;
                };
                Update: {
                    "actor_id"?: string | null;
                    "biz_id"?: string;
                    "booking_id"?: string | null;
                    "claimed_at"?: string | null;
                    "contact"?: Json | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "finished_at"?: string | null;
                    "guest_hash"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "payload"?: NonNullable<Json>;
                    "status"?: string;
                    "summary"?: NonNullable<Json>;
                };
                Relationships: [
                    {
                        foreignKeyName: "assistant_booking_drafts_actor_id_fkey";
                        columns: [
                            "actor_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "assistant_booking_drafts_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "assistant_booking_drafts_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "assistant_usage": {
                Row: {
                    "actor_id": string;
                    "biz_id": string;
                    "cache_read_tokens": number;
                    "cost_micro_usd": number;
                    "created_at": string;
                    "error_code": string | null;
                    "id": string;
                    "input_tokens": number;
                    "model": string | null;
                    "output_tokens": number;
                    "settled_at": string | null;
                    "status": string;
                    "tool_rounds": number;
                };
                ComputedFields: never;
                Insert: {
                    "actor_id": string;
                    "biz_id": string;
                    "cache_read_tokens"?: number;
                    "cost_micro_usd"?: number;
                    "created_at"?: string;
                    "error_code"?: string | null;
                    "id"?: string;
                    "input_tokens"?: number;
                    "model"?: string | null;
                    "output_tokens"?: number;
                    "settled_at"?: string | null;
                    "status"?: string;
                    "tool_rounds"?: number;
                };
                Update: {
                    "actor_id"?: string;
                    "biz_id"?: string;
                    "cache_read_tokens"?: number;
                    "cost_micro_usd"?: number;
                    "created_at"?: string;
                    "error_code"?: string | null;
                    "id"?: string;
                    "input_tokens"?: number;
                    "model"?: string | null;
                    "output_tokens"?: number;
                    "settled_at"?: string | null;
                    "status"?: string;
                    "tool_rounds"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "assistant_usage_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "billing_events": {
                Row: {
                    "actor": string | null;
                    "at": string;
                    "biz_id": string | null;
                    "id": string;
                    "kind": string;
                    "payload": NonNullable<Json>;
                };
                ComputedFields: never;
                Insert: {
                    "actor"?: string | null;
                    "at"?: string;
                    "biz_id"?: string | null;
                    "id"?: string;
                    "kind": string;
                    "payload"?: NonNullable<Json>;
                };
                Update: {
                    "actor"?: string | null;
                    "at"?: string;
                    "biz_id"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "payload"?: NonNullable<Json>;
                };
                Relationships: [
                ];
            };
            "billing_invoice_counters": {
                Row: {
                    "last_no": number;
                    "year": number;
                };
                ComputedFields: never;
                Insert: {
                    "last_no": number;
                    "year": number;
                };
                Update: {
                    "last_no"?: number;
                    "year"?: number;
                };
                Relationships: [
                ];
            };
            "billing_invoices": {
                Row: {
                    "billing_cycle": string;
                    "biz_id": string;
                    "buyer": NonNullable<Json>;
                    "discount_tyiyn": number;
                    "due_at": string;
                    "esf_number": string | null;
                    "id": string;
                    "issued_at": string;
                    "issued_by": string | null;
                    "number": string;
                    "offer_version": string;
                    "paid_at": string | null;
                    "period_end": string | null;
                    "period_kind": string;
                    "period_start": string | null;
                    "plan_code": string;
                    "price_tyiyn": number;
                    "promo_code": string | null;
                    "renewal_of_period_end": string | null;
                    "seller": NonNullable<Json>;
                    "status": string;
                    "tax_line": NonNullable<Json>;
                    "total_tyiyn": number;
                    "void_reason": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "billing_cycle": string;
                    "biz_id": string;
                    "buyer": NonNullable<Json>;
                    "discount_tyiyn"?: number;
                    "due_at": string;
                    "esf_number"?: string | null;
                    "id"?: string;
                    "issued_at"?: string;
                    "issued_by"?: string | null;
                    "number": string;
                    "offer_version": string;
                    "paid_at"?: string | null;
                    "period_end"?: string | null;
                    "period_kind": string;
                    "period_start"?: string | null;
                    "plan_code": string;
                    "price_tyiyn": number;
                    "promo_code"?: string | null;
                    "renewal_of_period_end"?: string | null;
                    "seller": NonNullable<Json>;
                    "status"?: string;
                    "tax_line": NonNullable<Json>;
                    "total_tyiyn": number;
                    "void_reason"?: string | null;
                };
                Update: {
                    "billing_cycle"?: string;
                    "biz_id"?: string;
                    "buyer"?: NonNullable<Json>;
                    "discount_tyiyn"?: number;
                    "due_at"?: string;
                    "esf_number"?: string | null;
                    "id"?: string;
                    "issued_at"?: string;
                    "issued_by"?: string | null;
                    "number"?: string;
                    "offer_version"?: string;
                    "paid_at"?: string | null;
                    "period_end"?: string | null;
                    "period_kind"?: string;
                    "period_start"?: string | null;
                    "plan_code"?: string;
                    "price_tyiyn"?: number;
                    "promo_code"?: string | null;
                    "renewal_of_period_end"?: string | null;
                    "seller"?: NonNullable<Json>;
                    "status"?: string;
                    "tax_line"?: NonNullable<Json>;
                    "total_tyiyn"?: number;
                    "void_reason"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "billing_invoices_plan_code_fkey";
                        columns: [
                            "plan_code"
                        ];
                        isOneToOne: false;
                        referencedRelation: "billing_plans";
                        referencedColumns: [
                            "code"
                        ];
                    }
                ];
            };
            "billing_notifications": {
                Row: {
                    "attempts": number;
                    "biz_id": string;
                    "channels": (string)[];
                    "claimed_until": string | null;
                    "created_at": string;
                    "id": string;
                    "kind": string;
                    "payload": NonNullable<Json>;
                    "period_key": string;
                    "sent_at": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "biz_id": string;
                    "channels"?: (string)[];
                    "claimed_until"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "kind": string;
                    "payload"?: NonNullable<Json>;
                    "period_key": string;
                    "sent_at"?: string | null;
                };
                Update: {
                    "attempts"?: number;
                    "biz_id"?: string;
                    "channels"?: (string)[];
                    "claimed_until"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "kind"?: string;
                    "payload"?: NonNullable<Json>;
                    "period_key"?: string;
                    "sent_at"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "billing_notifications_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "billing_offer_acceptances": {
                Row: {
                    "accepted_at": string;
                    "biz_id": string;
                    "id": string;
                    "ip": string | null;
                    "offer_version": string;
                    "user_agent": string | null;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "accepted_at"?: string;
                    "biz_id": string;
                    "id"?: string;
                    "ip"?: string | null;
                    "offer_version": string;
                    "user_agent"?: string | null;
                    "user_id": string;
                };
                Update: {
                    "accepted_at"?: string;
                    "biz_id"?: string;
                    "id"?: string;
                    "ip"?: string | null;
                    "offer_version"?: string;
                    "user_agent"?: string | null;
                    "user_id"?: string;
                };
                Relationships: [
                ];
            };
            "billing_payments": {
                Row: {
                    "amount_tyiyn": number;
                    "bank_reference": string | null;
                    "biz_id": string;
                    "confirmed_at": string | null;
                    "confirmed_by": string | null;
                    "id": string;
                    "invoice_id": string;
                    "kkm_receipt_no": string | null;
                    "method": string;
                    "paid_on": string;
                    "payer_inn": string | null;
                    "payer_name": string | null;
                    "receipt_path": string | null;
                    "reject_reason": string | null;
                    "rejected_at": string | null;
                    "rejected_by": string | null;
                    "reported_at": string;
                    "reported_by": string | null;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount_tyiyn": number;
                    "bank_reference"?: string | null;
                    "biz_id": string;
                    "confirmed_at"?: string | null;
                    "confirmed_by"?: string | null;
                    "id"?: string;
                    "invoice_id": string;
                    "kkm_receipt_no"?: string | null;
                    "method": string;
                    "paid_on": string;
                    "payer_inn"?: string | null;
                    "payer_name"?: string | null;
                    "receipt_path"?: string | null;
                    "reject_reason"?: string | null;
                    "rejected_at"?: string | null;
                    "rejected_by"?: string | null;
                    "reported_at"?: string;
                    "reported_by"?: string | null;
                    "status"?: string;
                };
                Update: {
                    "amount_tyiyn"?: number;
                    "bank_reference"?: string | null;
                    "biz_id"?: string;
                    "confirmed_at"?: string | null;
                    "confirmed_by"?: string | null;
                    "id"?: string;
                    "invoice_id"?: string;
                    "kkm_receipt_no"?: string | null;
                    "method"?: string;
                    "paid_on"?: string;
                    "payer_inn"?: string | null;
                    "payer_name"?: string | null;
                    "receipt_path"?: string | null;
                    "reject_reason"?: string | null;
                    "rejected_at"?: string | null;
                    "rejected_by"?: string | null;
                    "reported_at"?: string;
                    "reported_by"?: string | null;
                    "status"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "billing_payments_invoice_id_fkey";
                        columns: [
                            "invoice_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "billing_invoices";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "billing_plans": {
                Row: {
                    "assistant_monthly_cost_cap_micro_usd": number;
                    "assistant_monthly_quota": number;
                    "client_assistant_monthly_cost_cap_micro_usd": number;
                    "client_assistant_monthly_quota": number;
                    "code": string;
                    "features": (string)[];
                    "is_public": boolean;
                    "max_active_staff": number | null;
                    "max_branches": number;
                    "name_en": string;
                    "name_ky": string;
                    "name_ru": string;
                    "price_month_som": number;
                    "price_year_som": number;
                    "sort": number;
                    "updated_at": string;
                    "whatsapp_monthly_quota": number;
                };
                ComputedFields: never;
                Insert: {
                    "assistant_monthly_cost_cap_micro_usd"?: number;
                    "assistant_monthly_quota"?: number;
                    "client_assistant_monthly_cost_cap_micro_usd"?: number;
                    "client_assistant_monthly_quota"?: number;
                    "code": string;
                    "features"?: (string)[];
                    "is_public"?: boolean;
                    "max_active_staff"?: number | null;
                    "max_branches": number;
                    "name_en": string;
                    "name_ky": string;
                    "name_ru": string;
                    "price_month_som": number;
                    "price_year_som": number;
                    "sort"?: number;
                    "updated_at"?: string;
                    "whatsapp_monthly_quota": number;
                };
                Update: {
                    "assistant_monthly_cost_cap_micro_usd"?: number;
                    "assistant_monthly_quota"?: number;
                    "client_assistant_monthly_cost_cap_micro_usd"?: number;
                    "client_assistant_monthly_quota"?: number;
                    "code"?: string;
                    "features"?: (string)[];
                    "is_public"?: boolean;
                    "max_active_staff"?: number | null;
                    "max_branches"?: number;
                    "name_en"?: string;
                    "name_ky"?: string;
                    "name_ru"?: string;
                    "price_month_som"?: number;
                    "price_year_som"?: number;
                    "sort"?: number;
                    "updated_at"?: string;
                    "whatsapp_monthly_quota"?: number;
                };
                Relationships: [
                ];
            };
            "billing_promo_codes": {
                Row: {
                    "code": string;
                    "created_at": string;
                    "created_by": string | null;
                    "description": string | null;
                    "fixed_tyiyn": number | null;
                    "is_active": boolean;
                    "max_uses": number | null;
                    "percent": number | null;
                    "uses": number;
                    "valid_until": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "code": string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "description"?: string | null;
                    "fixed_tyiyn"?: number | null;
                    "is_active"?: boolean;
                    "max_uses"?: number | null;
                    "percent"?: number | null;
                    "uses"?: number;
                    "valid_until"?: string | null;
                };
                Update: {
                    "code"?: string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "description"?: string | null;
                    "fixed_tyiyn"?: number | null;
                    "is_active"?: boolean;
                    "max_uses"?: number | null;
                    "percent"?: number | null;
                    "uses"?: number;
                    "valid_until"?: string | null;
                };
                Relationships: [
                ];
            };
            "billing_refunds": {
                Row: {
                    "amount_tyiyn": number;
                    "biz_id": string;
                    "created_at": string;
                    "created_by": string | null;
                    "full_refund": boolean;
                    "id": string;
                    "invoice_id": string;
                    "payment_id": string;
                    "reason": string;
                    "reference": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "amount_tyiyn": number;
                    "biz_id": string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "full_refund": boolean;
                    "id"?: string;
                    "invoice_id": string;
                    "payment_id": string;
                    "reason": string;
                    "reference"?: string | null;
                };
                Update: {
                    "amount_tyiyn"?: number;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "full_refund"?: boolean;
                    "id"?: string;
                    "invoice_id"?: string;
                    "payment_id"?: string;
                    "reason"?: string;
                    "reference"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "billing_refunds_invoice_id_fkey";
                        columns: [
                            "invoice_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "billing_invoices";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "billing_refunds_payment_id_fkey";
                        columns: [
                            "payment_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "billing_payments";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "billing_settings": {
                Row: {
                    "ai_alert_micro_usd": number;
                    "assistant_prelaunch_cost_cap_micro_usd": number;
                    "assistant_prelaunch_quota": number;
                    "assistant_trial_cost_cap_micro_usd": number;
                    "assistant_trial_quota": number;
                    "client_assistant_prelaunch_cost_cap_micro_usd": number;
                    "client_assistant_prelaunch_quota": number;
                    "client_assistant_trial_cost_cap_micro_usd": number;
                    "client_assistant_trial_quota": number;
                    "grace_days": number;
                    "id": boolean;
                    "launch_trial_days": number;
                    "launched_at": string | null;
                    "offer_url": string | null;
                    "offer_version": string | null;
                    "renewal_notice_days": number;
                    "seller": NonNullable<Json>;
                    "tariff_rules_url": string | null;
                    "tax_profile": NonNullable<Json>;
                    "telegram_assistant_enabled": boolean;
                    "trial_days": number;
                    "updated_at": string;
                    "updated_by": string | null;
                    "weekly_digest_monthly_cost_cap_micro_usd": number;
                    "whatsapp_assistant_enabled": boolean;
                    "whatsapp_prelaunch_quota": number;
                };
                ComputedFields: never;
                Insert: {
                    "ai_alert_micro_usd"?: number;
                    "assistant_prelaunch_cost_cap_micro_usd"?: number;
                    "assistant_prelaunch_quota"?: number;
                    "assistant_trial_cost_cap_micro_usd"?: number;
                    "assistant_trial_quota"?: number;
                    "client_assistant_prelaunch_cost_cap_micro_usd"?: number;
                    "client_assistant_prelaunch_quota"?: number;
                    "client_assistant_trial_cost_cap_micro_usd"?: number;
                    "client_assistant_trial_quota"?: number;
                    "grace_days"?: number;
                    "id"?: boolean;
                    "launch_trial_days"?: number;
                    "launched_at"?: string | null;
                    "offer_url"?: string | null;
                    "offer_version"?: string | null;
                    "renewal_notice_days"?: number;
                    "seller"?: NonNullable<Json>;
                    "tariff_rules_url"?: string | null;
                    "tax_profile"?: NonNullable<Json>;
                    "telegram_assistant_enabled"?: boolean;
                    "trial_days"?: number;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                    "weekly_digest_monthly_cost_cap_micro_usd"?: number;
                    "whatsapp_assistant_enabled"?: boolean;
                    "whatsapp_prelaunch_quota"?: number;
                };
                Update: {
                    "ai_alert_micro_usd"?: number;
                    "assistant_prelaunch_cost_cap_micro_usd"?: number;
                    "assistant_prelaunch_quota"?: number;
                    "assistant_trial_cost_cap_micro_usd"?: number;
                    "assistant_trial_quota"?: number;
                    "client_assistant_prelaunch_cost_cap_micro_usd"?: number;
                    "client_assistant_prelaunch_quota"?: number;
                    "client_assistant_trial_cost_cap_micro_usd"?: number;
                    "client_assistant_trial_quota"?: number;
                    "grace_days"?: number;
                    "id"?: boolean;
                    "launch_trial_days"?: number;
                    "launched_at"?: string | null;
                    "offer_url"?: string | null;
                    "offer_version"?: string | null;
                    "renewal_notice_days"?: number;
                    "seller"?: NonNullable<Json>;
                    "tariff_rules_url"?: string | null;
                    "tax_profile"?: NonNullable<Json>;
                    "telegram_assistant_enabled"?: boolean;
                    "trial_days"?: number;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                    "weekly_digest_monthly_cost_cap_micro_usd"?: number;
                    "whatsapp_assistant_enabled"?: boolean;
                    "whatsapp_prelaunch_quota"?: number;
                };
                Relationships: [
                ];
            };
            "biz_day_metrics": {
                Row: {
                    "avg_branch_score": number | null;
                    "avg_rating": number | null;
                    "biz_id": string;
                    "created_at": string;
                    "day_score": number | null;
                    "id": string;
                    "metric_date": string;
                    "total_clients_count": number;
                    "total_revenue": number;
                    "total_reviews_count": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "avg_branch_score"?: number | null;
                    "avg_rating"?: number | null;
                    "biz_id": string;
                    "created_at"?: string;
                    "day_score"?: number | null;
                    "id"?: string;
                    "metric_date": string;
                    "total_clients_count"?: number;
                    "total_revenue"?: number;
                    "total_reviews_count"?: number;
                    "updated_at"?: string;
                };
                Update: {
                    "avg_branch_score"?: number | null;
                    "avg_rating"?: number | null;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "day_score"?: number | null;
                    "id"?: string;
                    "metric_date"?: string;
                    "total_clients_count"?: number;
                    "total_revenue"?: number;
                    "total_reviews_count"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "biz_day_metrics_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "booking_cancel_requests": {
                Row: {
                    "biz_id": string;
                    "booking_id": string;
                    "created_at": string;
                    "decided_at": string | null;
                    "decided_by": string | null;
                    "id": string;
                    "reason_code": string;
                    "reason_text": string | null;
                    "requested_by": string | null;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_id": string;
                    "created_at"?: string;
                    "decided_at"?: string | null;
                    "decided_by"?: string | null;
                    "id"?: string;
                    "reason_code": string;
                    "reason_text"?: string | null;
                    "requested_by"?: string | null;
                    "status"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_id"?: string;
                    "created_at"?: string;
                    "decided_at"?: string | null;
                    "decided_by"?: string | null;
                    "id"?: string;
                    "reason_code"?: string;
                    "reason_text"?: string | null;
                    "requested_by"?: string | null;
                    "status"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "booking_cancel_requests_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "booking_cancel_requests_decided_by_fkey";
                        columns: [
                            "decided_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "booking_cancel_requests_requested_by_fkey";
                        columns: [
                            "requested_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "booking_creation_requests": {
                Row: {
                    "booking_id": string | null;
                    "caller_hash": string;
                    "created_at": string;
                    "payload_hash": string;
                    "request_id": string;
                    "response": Json | null;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id"?: string | null;
                    "caller_hash": string;
                    "created_at"?: string;
                    "payload_hash": string;
                    "request_id": string;
                    "response"?: Json | null;
                };
                Update: {
                    "booking_id"?: string | null;
                    "caller_hash"?: string;
                    "created_at"?: string;
                    "payload_hash"?: string;
                    "request_id"?: string;
                    "response"?: Json | null;
                };
                Relationships: [
                ];
            };
            "booking_events": {
                Row: {
                    "actor_id": string | null;
                    "actor_role": string;
                    "biz_id": string;
                    "booking_id": string;
                    "client_told": boolean | null;
                    "created_at": string;
                    "desk_device_id": string | null;
                    "id": string;
                    "kind": string;
                    "new_staff_id": string | null;
                    "new_start_at": string | null;
                    "new_status": string;
                    "notification_revision": number;
                    "old_staff_id": string | null;
                    "old_start_at": string | null;
                    "old_status": string;
                    "reason_code": string | null;
                    "reason_text": string | null;
                    "shift_line": Json | null;
                    "via": string;
                };
                ComputedFields: never;
                Insert: {
                    "actor_id"?: string | null;
                    "actor_role": string;
                    "biz_id": string;
                    "booking_id": string;
                    "client_told"?: boolean | null;
                    "created_at"?: string;
                    "desk_device_id"?: string | null;
                    "id"?: string;
                    "kind": string;
                    "new_staff_id"?: string | null;
                    "new_start_at"?: string | null;
                    "new_status": string;
                    "notification_revision": number;
                    "old_staff_id"?: string | null;
                    "old_start_at"?: string | null;
                    "old_status": string;
                    "reason_code"?: string | null;
                    "reason_text"?: string | null;
                    "shift_line"?: Json | null;
                    "via": string;
                };
                Update: {
                    "actor_id"?: string | null;
                    "actor_role"?: string;
                    "biz_id"?: string;
                    "booking_id"?: string;
                    "client_told"?: boolean | null;
                    "created_at"?: string;
                    "desk_device_id"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "new_staff_id"?: string | null;
                    "new_start_at"?: string | null;
                    "new_status"?: string;
                    "notification_revision"?: number;
                    "old_staff_id"?: string | null;
                    "old_start_at"?: string | null;
                    "old_status"?: string;
                    "reason_code"?: string | null;
                    "reason_text"?: string | null;
                    "shift_line"?: Json | null;
                    "via"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "booking_events_actor_id_fkey";
                        columns: [
                            "actor_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "booking_events_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "booking_events_desk_device_id_fkey";
                        columns: [
                            "desk_device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "booking_guest_telegram": {
                Row: {
                    "booking_id": string;
                    "chat_id": number | null;
                    "created_at": string;
                    "linked_at": string | null;
                    "token_expires_at": string;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id": string;
                    "chat_id"?: number | null;
                    "created_at"?: string;
                    "linked_at"?: string | null;
                    "token_expires_at": string;
                    "token_hash": string;
                };
                Update: {
                    "booking_id"?: string;
                    "chat_id"?: number | null;
                    "created_at"?: string;
                    "linked_at"?: string | null;
                    "token_expires_at"?: string;
                    "token_hash"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "booking_guest_telegram_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "booking_notification_deliveries": {
                Row: {
                    "attempts": number;
                    "channel": string;
                    "delivery_key": string;
                    "event_id": string;
                    "first_attempt_at": string | null;
                    "last_error_code": string | null;
                    "payload": NonNullable<Json>;
                    "provider_id": string | null;
                    "recipient_access": string | null;
                    "recipient_user_id": string | null;
                    "sent_at": string | null;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "channel": string;
                    "delivery_key": string;
                    "event_id": string;
                    "first_attempt_at"?: string | null;
                    "last_error_code"?: string | null;
                    "payload": NonNullable<Json>;
                    "provider_id"?: string | null;
                    "recipient_access"?: string | null;
                    "recipient_user_id"?: string | null;
                    "sent_at"?: string | null;
                    "status"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "channel"?: string;
                    "delivery_key"?: string;
                    "event_id"?: string;
                    "first_attempt_at"?: string | null;
                    "last_error_code"?: string | null;
                    "payload"?: NonNullable<Json>;
                    "provider_id"?: string | null;
                    "recipient_access"?: string | null;
                    "recipient_user_id"?: string | null;
                    "sent_at"?: string | null;
                    "status"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "booking_notification_deliveries_event_id_fkey";
                        columns: [
                            "event_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "booking_notification_outbox";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "booking_notification_outbox": {
                Row: {
                    "attempts": number;
                    "available_at": string;
                    "booking_id": string;
                    "booking_revision": number;
                    "completed_at": string | null;
                    "created_at": string;
                    "event_type": string;
                    "id": string;
                    "last_error_code": string | null;
                    "lease_token": string | null;
                    "lease_until": string | null;
                    "payloads_pruned_at": string | null;
                    "prepared_at": string | null;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "available_at"?: string;
                    "booking_id": string;
                    "booking_revision": number;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "event_type": string;
                    "id"?: string;
                    "last_error_code"?: string | null;
                    "lease_token"?: string | null;
                    "lease_until"?: string | null;
                    "payloads_pruned_at"?: string | null;
                    "prepared_at"?: string | null;
                    "status"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "available_at"?: string;
                    "booking_id"?: string;
                    "booking_revision"?: number;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "event_type"?: string;
                    "id"?: string;
                    "last_error_code"?: string | null;
                    "lease_token"?: string | null;
                    "lease_until"?: string | null;
                    "payloads_pruned_at"?: string | null;
                    "prepared_at"?: string | null;
                    "status"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "booking_notification_outbox_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "booking_services": {
                Row: {
                    "booking_id": string;
                    "created_at": string;
                    "duration_min": number;
                    "id": string;
                    "order_index": number;
                    "price_from": number | null;
                    "price_to": number | null;
                    "service_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id": string;
                    "created_at"?: string;
                    "duration_min": number;
                    "id"?: string;
                    "order_index"?: number;
                    "price_from"?: number | null;
                    "price_to"?: number | null;
                    "service_id": string;
                };
                Update: {
                    "booking_id"?: string;
                    "created_at"?: string;
                    "duration_min"?: number;
                    "id"?: string;
                    "order_index"?: number;
                    "price_from"?: number | null;
                    "price_to"?: number | null;
                    "service_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "booking_services_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "booking_services_service_id_fkey";
                        columns: [
                            "service_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "services";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "bookings": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "client_email": string | null;
                    "client_id": string | null;
                    "client_locale": string | null;
                    "client_name": string | null;
                    "client_note": string | null;
                    "client_phone": string | null;
                    "created_at": string | null;
                    "created_via": string | null;
                    "end_at": string;
                    "expires_at": string | null;
                    "for_other": boolean;
                    "id": string;
                    "notification_revision": number;
                    "off_calendar": boolean;
                    "price_from": number | null;
                    "price_to": number | null;
                    "promotion_applied": Json | null;
                    "service_id": string;
                    "source": string | null;
                    "staff_id": string;
                    "start_at": string;
                    "status": Database["public"]['Enums']["booking_status"];
                    "subscription_applied": Json | null;
                    "time_range": unknown;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "client_email"?: string | null;
                    "client_id"?: string | null;
                    "client_locale"?: string | null;
                    "client_name"?: string | null;
                    "client_note"?: string | null;
                    "client_phone"?: string | null;
                    "created_at"?: string | null;
                    "created_via"?: string | null;
                    "end_at": string;
                    "expires_at"?: string | null;
                    "for_other"?: boolean;
                    "id"?: string;
                    "notification_revision"?: number;
                    "off_calendar"?: boolean;
                    "price_from"?: number | null;
                    "price_to"?: number | null;
                    "promotion_applied"?: Json | null;
                    "service_id": string;
                    "source"?: string | null;
                    "staff_id": string;
                    "start_at": string;
                    "status"?: Database["public"]['Enums']["booking_status"];
                    "subscription_applied"?: Json | null;
                    "time_range"?: never;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "client_email"?: string | null;
                    "client_id"?: string | null;
                    "client_locale"?: string | null;
                    "client_name"?: string | null;
                    "client_note"?: string | null;
                    "client_phone"?: string | null;
                    "created_at"?: string | null;
                    "created_via"?: string | null;
                    "end_at"?: string;
                    "expires_at"?: string | null;
                    "for_other"?: boolean;
                    "id"?: string;
                    "notification_revision"?: number;
                    "off_calendar"?: boolean;
                    "price_from"?: number | null;
                    "price_to"?: number | null;
                    "promotion_applied"?: Json | null;
                    "service_id"?: string;
                    "source"?: string | null;
                    "staff_id"?: string;
                    "start_at"?: string;
                    "status"?: Database["public"]['Enums']["booking_status"];
                    "subscription_applied"?: Json | null;
                    "time_range"?: never;
                };
                Relationships: [
                    {
                        foreignKeyName: "bookings_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "bookings_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "bookings_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "bookings_service_id_fkey";
                        columns: [
                            "service_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "services";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "bookings_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "branch_admins": {
                Row: {
                    "branch_id": string;
                    "created_at": string | null;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "branch_id": string;
                    "created_at"?: string | null;
                    "user_id": string;
                };
                Update: {
                    "branch_id"?: string;
                    "created_at"?: string | null;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "branch_admins_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "branch_closures": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "cancelled_at": string | null;
                    "cancelled_by": string | null;
                    "created_at": string;
                    "created_by": string | null;
                    "date_from": string;
                    "date_to": string;
                    "id": string;
                    "open_bookings_accepted": boolean;
                    "public_note": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "date_from": string;
                    "date_to": string;
                    "id"?: string;
                    "open_bookings_accepted"?: boolean;
                    "public_note"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "date_from"?: string;
                    "date_to"?: string;
                    "id"?: string;
                    "open_bookings_accepted"?: boolean;
                    "public_note"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "branch_closures_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "branch_closures_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "branch_day_metrics": {
                Row: {
                    "avg_rating": number | null;
                    "avg_staff_score": number | null;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "day_score": number | null;
                    "id": string;
                    "metric_date": string;
                    "total_clients_count": number;
                    "total_revenue": number;
                    "total_reviews_count": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "avg_rating"?: number | null;
                    "avg_staff_score"?: number | null;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string;
                    "day_score"?: number | null;
                    "id"?: string;
                    "metric_date": string;
                    "total_clients_count"?: number;
                    "total_revenue"?: number;
                    "total_reviews_count"?: number;
                    "updated_at"?: string;
                };
                Update: {
                    "avg_rating"?: number | null;
                    "avg_staff_score"?: number | null;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "day_score"?: number | null;
                    "id"?: string;
                    "metric_date"?: string;
                    "total_clients_count"?: number;
                    "total_revenue"?: number;
                    "total_reviews_count"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "branch_day_metrics_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "branch_day_metrics_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "branch_promotions": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "deactivated_at": string | null;
                    "description_en": string | null;
                    "description_ky": string | null;
                    "description_ru": string | null;
                    "id": string;
                    "is_active": boolean;
                    "params": NonNullable<Json>;
                    "promotion_type": Database["public"]['Enums']["promotion_type"];
                    "title_en": string | null;
                    "title_ky": string | null;
                    "title_ru": string;
                    "updated_at": string;
                    "valid_from": string | null;
                    "valid_to": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string;
                    "deactivated_at"?: string | null;
                    "description_en"?: string | null;
                    "description_ky"?: string | null;
                    "description_ru"?: string | null;
                    "id"?: string;
                    "is_active"?: boolean;
                    "params"?: NonNullable<Json>;
                    "promotion_type": Database["public"]['Enums']["promotion_type"];
                    "title_en"?: string | null;
                    "title_ky"?: string | null;
                    "title_ru": string;
                    "updated_at"?: string;
                    "valid_from"?: string | null;
                    "valid_to"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "deactivated_at"?: string | null;
                    "description_en"?: string | null;
                    "description_ky"?: string | null;
                    "description_ru"?: string | null;
                    "id"?: string;
                    "is_active"?: boolean;
                    "params"?: NonNullable<Json>;
                    "promotion_type"?: Database["public"]['Enums']["promotion_type"];
                    "title_en"?: string | null;
                    "title_ky"?: string | null;
                    "title_ru"?: string;
                    "updated_at"?: string;
                    "valid_from"?: string | null;
                    "valid_to"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "branch_promotions_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "branch_promotions_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "branch_working_hours": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "breaks": NonNullable<Json>;
                    "created_at": string;
                    "day_of_week": number;
                    "id": string;
                    "intervals": NonNullable<Json>;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "breaks"?: NonNullable<Json>;
                    "created_at"?: string;
                    "day_of_week": number;
                    "id"?: string;
                    "intervals"?: NonNullable<Json>;
                    "updated_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "breaks"?: NonNullable<Json>;
                    "created_at"?: string;
                    "day_of_week"?: number;
                    "id"?: string;
                    "intervals"?: NonNullable<Json>;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "branch_working_hours_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "branch_working_hours_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "branches": {
                Row: {
                    "address": string | null;
                    "biz_id": string;
                    "city": string | null;
                    "contact_email": string | null;
                    "contact_phone": string | null;
                    "contact_whatsapp": string | null;
                    "coords": unknown;
                    "created_at": string | null;
                    "directory_links": NonNullable<Json>;
                    "id": string;
                    "inherit_business_contacts": boolean;
                    "is_active": boolean | null;
                    "last_rating_recalculated_at": string | null;
                    "lat": number | null;
                    "lon": number | null;
                    "name": string;
                    "rating_score": number | null;
                    "rating_updated_at": string | null;
                    "review_avg": number | null;
                    "review_count": number;
                    "website_url": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "address"?: string | null;
                    "biz_id": string;
                    "city"?: string | null;
                    "contact_email"?: string | null;
                    "contact_phone"?: string | null;
                    "contact_whatsapp"?: string | null;
                    "coords"?: unknown;
                    "created_at"?: string | null;
                    "directory_links"?: NonNullable<Json>;
                    "id"?: string;
                    "inherit_business_contacts"?: boolean;
                    "is_active"?: boolean | null;
                    "last_rating_recalculated_at"?: string | null;
                    "lat"?: never;
                    "lon"?: never;
                    "name": string;
                    "rating_score"?: number | null;
                    "rating_updated_at"?: string | null;
                    "review_avg"?: number | null;
                    "review_count"?: number;
                    "website_url"?: string | null;
                };
                Update: {
                    "address"?: string | null;
                    "biz_id"?: string;
                    "city"?: string | null;
                    "contact_email"?: string | null;
                    "contact_phone"?: string | null;
                    "contact_whatsapp"?: string | null;
                    "coords"?: unknown;
                    "created_at"?: string | null;
                    "directory_links"?: NonNullable<Json>;
                    "id"?: string;
                    "inherit_business_contacts"?: boolean;
                    "is_active"?: boolean | null;
                    "last_rating_recalculated_at"?: string | null;
                    "lat"?: never;
                    "lon"?: never;
                    "name"?: string;
                    "rating_score"?: number | null;
                    "rating_updated_at"?: string | null;
                    "review_avg"?: number | null;
                    "review_count"?: number;
                    "website_url"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "branches_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_admin_invitations": {
                Row: {
                    "accepted_at": string | null;
                    "accepted_by": string | null;
                    "all_branches": boolean;
                    "biz_id": string;
                    "branch_ids": (string)[];
                    "created_at": string;
                    "created_by": string | null;
                    "expires_at": string;
                    "id": string;
                    "status": string;
                    "target_user_id": string | null;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "accepted_at"?: string | null;
                    "accepted_by"?: string | null;
                    "all_branches": boolean;
                    "biz_id": string;
                    "branch_ids"?: (string)[];
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "expires_at"?: string;
                    "id"?: string;
                    "status"?: string;
                    "target_user_id"?: string | null;
                    "token_hash": string;
                };
                Update: {
                    "accepted_at"?: string | null;
                    "accepted_by"?: string | null;
                    "all_branches"?: boolean;
                    "biz_id"?: string;
                    "branch_ids"?: (string)[];
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "expires_at"?: string;
                    "id"?: string;
                    "status"?: string;
                    "target_user_id"?: string | null;
                    "token_hash"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_admin_invitations_accepted_by_fkey";
                        columns: [
                            "accepted_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admin_invitations_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admin_invitations_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admin_invitations_target_user_id_fkey";
                        columns: [
                            "target_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_admin_log": {
                Row: {
                    "action": string;
                    "actor_id": string | null;
                    "biz_id": string;
                    "booking_id": string | null;
                    "created_at": string;
                    "id": string;
                    "target_user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor_id"?: string | null;
                    "biz_id": string;
                    "booking_id"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "target_user_id"?: string | null;
                };
                Update: {
                    "action"?: string;
                    "actor_id"?: string | null;
                    "biz_id"?: string;
                    "booking_id"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "target_user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_admin_log_actor_id_fkey";
                        columns: [
                            "actor_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admin_log_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admin_log_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admin_log_target_user_id_fkey";
                        columns: [
                            "target_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_admins": {
                Row: {
                    "all_branches": boolean;
                    "biz_id": string;
                    "granted_at": string;
                    "granted_by": string | null;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "all_branches"?: boolean;
                    "biz_id": string;
                    "granted_at"?: string;
                    "granted_by"?: string | null;
                    "user_id": string;
                };
                Update: {
                    "all_branches"?: boolean;
                    "biz_id"?: string;
                    "granted_at"?: string;
                    "granted_by"?: string | null;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_admins_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admins_granted_by_fkey";
                        columns: [
                            "granted_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_admins_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_client_audit": {
                Row: {
                    "action": string;
                    "actor_user_id": string | null;
                    "after_body": string | null;
                    "after_pinned": boolean | null;
                    "at": string;
                    "before_body": string | null;
                    "before_pinned": boolean | null;
                    "biz_id": string;
                    "business_client_id": string;
                    "id": string;
                    "note_id": string | null;
                    "other_kind": string | null;
                    "other_masked_phone": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor_user_id"?: string | null;
                    "after_body"?: string | null;
                    "after_pinned"?: boolean | null;
                    "at"?: string;
                    "before_body"?: string | null;
                    "before_pinned"?: boolean | null;
                    "biz_id": string;
                    "business_client_id": string;
                    "id"?: string;
                    "note_id"?: string | null;
                    "other_kind"?: string | null;
                    "other_masked_phone"?: string | null;
                };
                Update: {
                    "action"?: string;
                    "actor_user_id"?: string | null;
                    "after_body"?: string | null;
                    "after_pinned"?: boolean | null;
                    "at"?: string;
                    "before_body"?: string | null;
                    "before_pinned"?: boolean | null;
                    "biz_id"?: string;
                    "business_client_id"?: string;
                    "id"?: string;
                    "note_id"?: string | null;
                    "other_kind"?: string | null;
                    "other_masked_phone"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_client_audit_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_client_audit_business_client_id_fkey";
                        columns: [
                            "business_client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "business_clients";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_client_notes": {
                Row: {
                    "author_staff_id": string | null;
                    "author_user_id": string;
                    "biz_id": string;
                    "body": string;
                    "booking_id": string | null;
                    "business_client_id": string;
                    "created_at": string;
                    "deleted_at": string | null;
                    "deleted_by": string | null;
                    "id": string;
                    "pinned": boolean;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "author_staff_id"?: string | null;
                    "author_user_id": string;
                    "biz_id": string;
                    "body": string;
                    "booking_id"?: string | null;
                    "business_client_id": string;
                    "created_at"?: string;
                    "deleted_at"?: string | null;
                    "deleted_by"?: string | null;
                    "id"?: string;
                    "pinned"?: boolean;
                    "updated_at"?: string;
                };
                Update: {
                    "author_staff_id"?: string | null;
                    "author_user_id"?: string;
                    "biz_id"?: string;
                    "body"?: string;
                    "booking_id"?: string | null;
                    "business_client_id"?: string;
                    "created_at"?: string;
                    "deleted_at"?: string | null;
                    "deleted_by"?: string | null;
                    "id"?: string;
                    "pinned"?: boolean;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_client_notes_author_staff_id_fkey";
                        columns: [
                            "author_staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_client_notes_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_client_notes_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_client_notes_business_client_id_fkey";
                        columns: [
                            "business_client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "business_clients";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_clients": {
                Row: {
                    "anonymized_at": string | null;
                    "biz_id": string;
                    "client_id": string | null;
                    "created_at": string;
                    "created_by": string | null;
                    "id": string;
                    "imported_at": string | null;
                    "imported_name": string | null;
                    "merged_at": string | null;
                    "merged_by": string | null;
                    "merged_into_id": string | null;
                    "phone_e164": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "anonymized_at"?: string | null;
                    "biz_id": string;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "id"?: string;
                    "imported_at"?: string | null;
                    "imported_name"?: string | null;
                    "merged_at"?: string | null;
                    "merged_by"?: string | null;
                    "merged_into_id"?: string | null;
                    "phone_e164"?: string | null;
                };
                Update: {
                    "anonymized_at"?: string | null;
                    "biz_id"?: string;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "id"?: string;
                    "imported_at"?: string | null;
                    "imported_name"?: string | null;
                    "merged_at"?: string | null;
                    "merged_by"?: string | null;
                    "merged_into_id"?: string | null;
                    "phone_e164"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_clients_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_clients_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_clients_merged_same_biz_fkey";
                        columns: [
                            "biz_id",
                            "merged_into_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "business_clients";
                        referencedColumns: [
                            "biz_id",
                            "id"
                        ];
                    }
                ];
            };
            "business_creation_audit_log": {
                Row: {
                    "actor_user_id": string | null;
                    "application_id": string | null;
                    "business_id": string;
                    "created_at": string;
                    "event_type": string;
                    "id": string;
                    "metadata": NonNullable<Json>;
                    "reason": string | null;
                    "source": string;
                };
                ComputedFields: never;
                Insert: {
                    "actor_user_id"?: string | null;
                    "application_id"?: string | null;
                    "business_id": string;
                    "created_at"?: string;
                    "event_type": string;
                    "id"?: string;
                    "metadata"?: NonNullable<Json>;
                    "reason"?: string | null;
                    "source": string;
                };
                Update: {
                    "actor_user_id"?: string | null;
                    "application_id"?: string | null;
                    "business_id"?: string;
                    "created_at"?: string;
                    "event_type"?: string;
                    "id"?: string;
                    "metadata"?: NonNullable<Json>;
                    "reason"?: string | null;
                    "source"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_creation_audit_log_actor_user_id_fkey";
                        columns: [
                            "actor_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_creation_audit_log_application_id_fkey";
                        columns: [
                            "application_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "business_registration_applications";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_creation_audit_log_business_id_fkey";
                        columns: [
                            "business_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_daily_stats": {
                Row: {
                    "biz_id": string;
                    "booking_flow_starts": number;
                    "bookings_confirmed_or_paid": number;
                    "bookings_created": number;
                    "business_page_views": number;
                    "created_at": string;
                    "date": string;
                    "home_views": number;
                    "promo_bookings": number;
                    "promo_revenue": number;
                    "total_revenue": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_flow_starts"?: number;
                    "bookings_confirmed_or_paid"?: number;
                    "bookings_created"?: number;
                    "business_page_views"?: number;
                    "created_at"?: string;
                    "date": string;
                    "home_views"?: number;
                    "promo_bookings"?: number;
                    "promo_revenue"?: number;
                    "total_revenue"?: number;
                    "updated_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_flow_starts"?: number;
                    "bookings_confirmed_or_paid"?: number;
                    "bookings_created"?: number;
                    "business_page_views"?: number;
                    "created_at"?: string;
                    "date"?: string;
                    "home_views"?: number;
                    "promo_bookings"?: number;
                    "promo_revenue"?: number;
                    "total_revenue"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_daily_stats_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_finance_off_periods": {
                Row: {
                    "biz_id": string;
                    "id": number;
                    "off_from": string;
                    "off_to": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "id"?: never;
                    "off_from"?: string;
                    "off_to"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "id"?: never;
                    "off_from"?: string;
                    "off_to"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_finance_off_periods_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_hourly_load": {
                Row: {
                    "biz_id": string;
                    "bookings_count": number;
                    "branch_id": string;
                    "created_at": string;
                    "date": string;
                    "hour": number;
                    "promo_bookings_count": number;
                    "staff_count": number | null;
                    "unique_clients_count": number | null;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "bookings_count"?: number;
                    "branch_id": string;
                    "created_at"?: string;
                    "date": string;
                    "hour": number;
                    "promo_bookings_count"?: number;
                    "staff_count"?: number | null;
                    "unique_clients_count"?: number | null;
                    "updated_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "bookings_count"?: number;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "date"?: string;
                    "hour"?: number;
                    "promo_bookings_count"?: number;
                    "staff_count"?: number | null;
                    "unique_clients_count"?: number | null;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_hourly_load_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_hourly_load_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_registration_applications": {
                Row: {
                    "applicant_user_id": string | null;
                    "business_name": string;
                    "category": string | null;
                    "city": string | null;
                    "comment": string | null;
                    "contact_name": string;
                    "created_at": string;
                    "created_business_id": string | null;
                    "directory_links": NonNullable<Json>;
                    "email": string | null;
                    "id": string;
                    "phone": string;
                    "prior_submission_count": number;
                    "review_note": string | null;
                    "reviewed_at": string | null;
                    "reviewed_by": string | null;
                    "risk_flags": (string)[];
                    "source": string;
                    "status": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "applicant_user_id"?: string | null;
                    "business_name": string;
                    "category"?: string | null;
                    "city"?: string | null;
                    "comment"?: string | null;
                    "contact_name": string;
                    "created_at"?: string;
                    "created_business_id"?: string | null;
                    "directory_links"?: NonNullable<Json>;
                    "email"?: string | null;
                    "id"?: string;
                    "phone": string;
                    "prior_submission_count"?: number;
                    "review_note"?: string | null;
                    "reviewed_at"?: string | null;
                    "reviewed_by"?: string | null;
                    "risk_flags"?: (string)[];
                    "source"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Update: {
                    "applicant_user_id"?: string | null;
                    "business_name"?: string;
                    "category"?: string | null;
                    "city"?: string | null;
                    "comment"?: string | null;
                    "contact_name"?: string;
                    "created_at"?: string;
                    "created_business_id"?: string | null;
                    "directory_links"?: NonNullable<Json>;
                    "email"?: string | null;
                    "id"?: string;
                    "phone"?: string;
                    "prior_submission_count"?: number;
                    "review_note"?: string | null;
                    "reviewed_at"?: string | null;
                    "reviewed_by"?: string | null;
                    "risk_flags"?: (string)[];
                    "source"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_registration_applications_applicant_user_id_fkey";
                        columns: [
                            "applicant_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_registration_applications_created_business_id_fkey";
                        columns: [
                            "created_business_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_registration_applications_reviewed_by_fkey";
                        columns: [
                            "reviewed_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_role_applications": {
                Row: {
                    "applicant_email": string | null;
                    "applicant_name": string | null;
                    "applicant_phone": string | null;
                    "applicant_user_id": string;
                    "biz_id": string;
                    "created_at": string;
                    "evidence_links": NonNullable<Json>;
                    "id": string;
                    "message": string | null;
                    "policy_version": number;
                    "prior_submission_count": number;
                    "requested_role": string;
                    "review_note": string | null;
                    "reviewed_at": string | null;
                    "reviewed_by": string | null;
                    "risk_flags": (string)[];
                    "source": string;
                    "status": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "applicant_email"?: string | null;
                    "applicant_name"?: string | null;
                    "applicant_phone"?: string | null;
                    "applicant_user_id": string;
                    "biz_id": string;
                    "created_at"?: string;
                    "evidence_links"?: NonNullable<Json>;
                    "id"?: string;
                    "message"?: string | null;
                    "policy_version"?: number;
                    "prior_submission_count"?: number;
                    "requested_role": string;
                    "review_note"?: string | null;
                    "reviewed_at"?: string | null;
                    "reviewed_by"?: string | null;
                    "risk_flags"?: (string)[];
                    "source"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Update: {
                    "applicant_email"?: string | null;
                    "applicant_name"?: string | null;
                    "applicant_phone"?: string | null;
                    "applicant_user_id"?: string;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "evidence_links"?: NonNullable<Json>;
                    "id"?: string;
                    "message"?: string | null;
                    "policy_version"?: number;
                    "prior_submission_count"?: number;
                    "requested_role"?: string;
                    "review_note"?: string | null;
                    "reviewed_at"?: string | null;
                    "reviewed_by"?: string | null;
                    "risk_flags"?: (string)[];
                    "source"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_role_applications_applicant_user_id_fkey";
                        columns: [
                            "applicant_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_role_applications_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_role_applications_reviewed_by_fkey";
                        columns: [
                            "reviewed_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_sections": {
                Row: {
                    "biz_id": string;
                    "changed_at": string;
                    "changed_by": string | null;
                    "is_on": boolean;
                    "section": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "changed_at"?: string;
                    "changed_by"?: string | null;
                    "is_on": boolean;
                    "section": string;
                };
                Update: {
                    "biz_id"?: string;
                    "changed_at"?: string;
                    "changed_by"?: string | null;
                    "is_on"?: boolean;
                    "section"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_sections_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_sections_changed_by_fkey";
                        columns: [
                            "changed_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "business_subscriptions": {
                Row: {
                    "billing_cycle": string | null;
                    "biz_id": string;
                    "buyer": NonNullable<Json>;
                    "cancel_at_period_end": boolean;
                    "created_at": string;
                    "current_period_end": string | null;
                    "current_period_start": string | null;
                    "grace_ends_at": string | null;
                    "pending_plan_code": string | null;
                    "plan_code": string;
                    "price_locked_until": string | null;
                    "promo_code": string | null;
                    "status": string;
                    "trial_ends_at": string | null;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "billing_cycle"?: string | null;
                    "biz_id": string;
                    "buyer"?: NonNullable<Json>;
                    "cancel_at_period_end"?: boolean;
                    "created_at"?: string;
                    "current_period_end"?: string | null;
                    "current_period_start"?: string | null;
                    "grace_ends_at"?: string | null;
                    "pending_plan_code"?: string | null;
                    "plan_code": string;
                    "price_locked_until"?: string | null;
                    "promo_code"?: string | null;
                    "status": string;
                    "trial_ends_at"?: string | null;
                    "updated_at"?: string;
                };
                Update: {
                    "billing_cycle"?: string | null;
                    "biz_id"?: string;
                    "buyer"?: NonNullable<Json>;
                    "cancel_at_period_end"?: boolean;
                    "created_at"?: string;
                    "current_period_end"?: string | null;
                    "current_period_start"?: string | null;
                    "grace_ends_at"?: string | null;
                    "pending_plan_code"?: string | null;
                    "plan_code"?: string;
                    "price_locked_until"?: string | null;
                    "promo_code"?: string | null;
                    "status"?: string;
                    "trial_ends_at"?: string | null;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "business_subscriptions_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "business_subscriptions_pending_plan_code_fkey";
                        columns: [
                            "pending_plan_code"
                        ];
                        isOneToOne: false;
                        referencedRelation: "billing_plans";
                        referencedColumns: [
                            "code"
                        ];
                    },
                    {
                        foreignKeyName: "business_subscriptions_plan_code_fkey";
                        columns: [
                            "plan_code"
                        ];
                        isOneToOne: false;
                        referencedRelation: "billing_plans";
                        referencedColumns: [
                            "code"
                        ];
                    }
                ];
            };
            "businesses": {
                Row: {
                    "address": string | null;
                    "audience": string;
                    "booking_cancel_by": string;
                    "branch_limit": number;
                    "categories": (string)[] | null;
                    "city_id": string | null;
                    "client_assistant_enabled": boolean;
                    "client_chat_staff_enabled": boolean;
                    "contact_email": string | null;
                    "contact_phone": string | null;
                    "contact_whatsapp": string | null;
                    "coords": unknown;
                    "cover_url": string | null;
                    "created_at": string | null;
                    "created_by_user_id": string | null;
                    "creation_source": string;
                    "description": string | null;
                    "email_notify_to": (string)[] | null;
                    "id": string;
                    "in_catalog": boolean;
                    "is_approved": boolean | null;
                    "last_rating_recalculated_at": string | null;
                    "logo_url": string | null;
                    "name": string;
                    "owner_id": string | null;
                    "phones": (string)[] | null;
                    "plan": string | null;
                    "ranking_opt_out": boolean;
                    "rating_score": number | null;
                    "rating_updated_at": string | null;
                    "return_reminders_default_days": number | null;
                    "return_reminders_enabled": boolean;
                    "return_reminders_enabled_at": string | null;
                    "review_avg": number | null;
                    "review_count": number;
                    "review_requests_enabled": boolean;
                    "shift_open_radius_m": number | null;
                    "slug": string;
                    "source_application_id": string | null;
                    "telegram_assistant_enabled": boolean;
                    "tz": string | null;
                    "walk_in_call_timeout_min": number;
                    "walk_in_join_radius_m": number | null;
                    "walk_in_max_wait_min": number;
                    "walk_in_max_waiting": number;
                    "walk_in_queue_mode": string;
                    "walk_in_requires_shift": boolean;
                    "website_url": string | null;
                    "weekly_digest_email": boolean;
                    "weekly_digest_push": boolean;
                    "whatsapp_assistant_enabled": boolean;
                    "whatsapp_code": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "address"?: string | null;
                    "audience"?: string;
                    "booking_cancel_by"?: string;
                    "branch_limit"?: number;
                    "categories"?: (string)[] | null;
                    "city_id"?: string | null;
                    "client_assistant_enabled"?: boolean;
                    "client_chat_staff_enabled"?: boolean;
                    "contact_email"?: string | null;
                    "contact_phone"?: string | null;
                    "contact_whatsapp"?: string | null;
                    "coords"?: unknown;
                    "cover_url"?: string | null;
                    "created_at"?: string | null;
                    "created_by_user_id"?: string | null;
                    "creation_source"?: string;
                    "description"?: string | null;
                    "email_notify_to"?: (string)[] | null;
                    "id"?: string;
                    "in_catalog"?: boolean;
                    "is_approved"?: boolean | null;
                    "last_rating_recalculated_at"?: string | null;
                    "logo_url"?: string | null;
                    "name": string;
                    "owner_id"?: string | null;
                    "phones"?: (string)[] | null;
                    "plan"?: string | null;
                    "ranking_opt_out"?: boolean;
                    "rating_score"?: number | null;
                    "rating_updated_at"?: string | null;
                    "return_reminders_default_days"?: number | null;
                    "return_reminders_enabled"?: boolean;
                    "return_reminders_enabled_at"?: string | null;
                    "review_avg"?: number | null;
                    "review_count"?: number;
                    "review_requests_enabled"?: boolean;
                    "shift_open_radius_m"?: number | null;
                    "slug": string;
                    "source_application_id"?: string | null;
                    "telegram_assistant_enabled"?: boolean;
                    "tz"?: string | null;
                    "walk_in_call_timeout_min"?: number;
                    "walk_in_join_radius_m"?: number | null;
                    "walk_in_max_wait_min"?: number;
                    "walk_in_max_waiting"?: number;
                    "walk_in_queue_mode"?: string;
                    "walk_in_requires_shift"?: boolean;
                    "website_url"?: string | null;
                    "weekly_digest_email"?: boolean;
                    "weekly_digest_push"?: boolean;
                    "whatsapp_assistant_enabled"?: boolean;
                    "whatsapp_code"?: string | null;
                };
                Update: {
                    "address"?: string | null;
                    "audience"?: string;
                    "booking_cancel_by"?: string;
                    "branch_limit"?: number;
                    "categories"?: (string)[] | null;
                    "city_id"?: string | null;
                    "client_assistant_enabled"?: boolean;
                    "client_chat_staff_enabled"?: boolean;
                    "contact_email"?: string | null;
                    "contact_phone"?: string | null;
                    "contact_whatsapp"?: string | null;
                    "coords"?: unknown;
                    "cover_url"?: string | null;
                    "created_at"?: string | null;
                    "created_by_user_id"?: string | null;
                    "creation_source"?: string;
                    "description"?: string | null;
                    "email_notify_to"?: (string)[] | null;
                    "id"?: string;
                    "in_catalog"?: boolean;
                    "is_approved"?: boolean | null;
                    "last_rating_recalculated_at"?: string | null;
                    "logo_url"?: string | null;
                    "name"?: string;
                    "owner_id"?: string | null;
                    "phones"?: (string)[] | null;
                    "plan"?: string | null;
                    "ranking_opt_out"?: boolean;
                    "rating_score"?: number | null;
                    "rating_updated_at"?: string | null;
                    "return_reminders_default_days"?: number | null;
                    "return_reminders_enabled"?: boolean;
                    "return_reminders_enabled_at"?: string | null;
                    "review_avg"?: number | null;
                    "review_count"?: number;
                    "review_requests_enabled"?: boolean;
                    "shift_open_radius_m"?: number | null;
                    "slug"?: string;
                    "source_application_id"?: string | null;
                    "telegram_assistant_enabled"?: boolean;
                    "tz"?: string | null;
                    "walk_in_call_timeout_min"?: number;
                    "walk_in_join_radius_m"?: number | null;
                    "walk_in_max_wait_min"?: number;
                    "walk_in_max_waiting"?: number;
                    "walk_in_queue_mode"?: string;
                    "walk_in_requires_shift"?: boolean;
                    "website_url"?: string | null;
                    "weekly_digest_email"?: boolean;
                    "weekly_digest_push"?: boolean;
                    "whatsapp_assistant_enabled"?: boolean;
                    "whatsapp_code"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "businesses_created_by_user_id_fkey";
                        columns: [
                            "created_by_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "businesses_owner_id_fkey";
                        columns: [
                            "owner_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "businesses_source_application_id_fkey";
                        columns: [
                            "source_application_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "business_registration_applications";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "categories": {
                Row: {
                    "created_at": string | null;
                    "id": string;
                    "is_active": boolean | null;
                    "name_ru": string;
                    "slug": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string | null;
                    "id"?: string;
                    "is_active"?: boolean | null;
                    "name_ru": string;
                    "slug": string;
                };
                Update: {
                    "created_at"?: string | null;
                    "id"?: string;
                    "is_active"?: boolean | null;
                    "name_ru"?: string;
                    "slug"?: string;
                };
                Relationships: [
                ];
            };
            "client_assistant_usage": {
                Row: {
                    "biz_id": string;
                    "cache_read_tokens": number;
                    "channel": string;
                    "client_id": string | null;
                    "cost_micro_usd": number;
                    "created_at": string;
                    "error_code": string | null;
                    "guest_hash": string | null;
                    "id": string;
                    "input_tokens": number;
                    "model": string | null;
                    "output_tokens": number;
                    "phone_hash": string | null;
                    "settled_at": string | null;
                    "status": string;
                    "tool_rounds": number;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "cache_read_tokens"?: number;
                    "channel"?: string;
                    "client_id"?: string | null;
                    "cost_micro_usd"?: number;
                    "created_at"?: string;
                    "error_code"?: string | null;
                    "guest_hash"?: string | null;
                    "id"?: string;
                    "input_tokens"?: number;
                    "model"?: string | null;
                    "output_tokens"?: number;
                    "phone_hash"?: string | null;
                    "settled_at"?: string | null;
                    "status"?: string;
                    "tool_rounds"?: number;
                };
                Update: {
                    "biz_id"?: string;
                    "cache_read_tokens"?: number;
                    "channel"?: string;
                    "client_id"?: string | null;
                    "cost_micro_usd"?: number;
                    "created_at"?: string;
                    "error_code"?: string | null;
                    "guest_hash"?: string | null;
                    "id"?: string;
                    "input_tokens"?: number;
                    "model"?: string | null;
                    "output_tokens"?: number;
                    "phone_hash"?: string | null;
                    "settled_at"?: string | null;
                    "status"?: string;
                    "tool_rounds"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_assistant_usage_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_assistant_usage_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_chat_messages": {
                Row: {
                    "author": string;
                    "author_user_id": string | null;
                    "before_call": boolean;
                    "body": string;
                    "created_at": string;
                    "id": number;
                    "thread_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "author": string;
                    "author_user_id"?: string | null;
                    "before_call"?: boolean;
                    "body": string;
                    "created_at"?: string;
                    "id"?: never;
                    "thread_id": string;
                };
                Update: {
                    "author"?: string;
                    "author_user_id"?: string | null;
                    "before_call"?: boolean;
                    "body"?: string;
                    "created_at"?: string;
                    "id"?: never;
                    "thread_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_chat_messages_author_user_id_fkey";
                        columns: [
                            "author_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_chat_messages_thread_id_fkey";
                        columns: [
                            "thread_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "client_chat_threads";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_chat_notices": {
                Row: {
                    "attempts": number;
                    "audience": string;
                    "created_at": string;
                    "due_at": string;
                    "finished_at": string | null;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "sent_user_ids": (string)[];
                    "status": string;
                    "thread_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "audience": string;
                    "created_at"?: string;
                    "due_at"?: string;
                    "finished_at"?: string | null;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "status"?: string;
                    "thread_id": string;
                };
                Update: {
                    "attempts"?: number;
                    "audience"?: string;
                    "created_at"?: string;
                    "due_at"?: string;
                    "finished_at"?: string | null;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "status"?: string;
                    "thread_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_chat_notices_thread_id_fkey";
                        columns: [
                            "thread_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "client_chat_threads";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_chat_threads": {
                Row: {
                    "biz_id": string;
                    "client_id": string;
                    "client_seen_at": string;
                    "closed_at": string | null;
                    "closed_by": string | null;
                    "created_at": string;
                    "id": string;
                    "last_client_at": string;
                    "last_staff_at": string | null;
                    "status": string;
                    "telegram_sent_id": number | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "client_id": string;
                    "client_seen_at"?: string;
                    "closed_at"?: string | null;
                    "closed_by"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "last_client_at"?: string;
                    "last_staff_at"?: string | null;
                    "status"?: string;
                    "telegram_sent_id"?: number | null;
                };
                Update: {
                    "biz_id"?: string;
                    "client_id"?: string;
                    "client_seen_at"?: string;
                    "closed_at"?: string | null;
                    "closed_by"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "last_client_at"?: string;
                    "last_staff_at"?: string | null;
                    "status"?: string;
                    "telegram_sent_id"?: number | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_chat_threads_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_chat_threads_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_favorites": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "client_id": string;
                    "created_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "client_id": string;
                    "created_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "client_id"?: string;
                    "created_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_favorites_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_favorites_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_favorites_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_promotion_usage": {
                Row: {
                    "biz_id": string;
                    "booking_id": string | null;
                    "branch_id": string;
                    "client_id": string;
                    "created_at": string;
                    "id": string;
                    "promotion_id": string;
                    "promotion_type": Database["public"]['Enums']["promotion_type"];
                    "usage_data": NonNullable<Json>;
                    "used_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_id"?: string | null;
                    "branch_id": string;
                    "client_id": string;
                    "created_at"?: string;
                    "id"?: string;
                    "promotion_id": string;
                    "promotion_type": Database["public"]['Enums']["promotion_type"];
                    "usage_data"?: NonNullable<Json>;
                    "used_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_id"?: string | null;
                    "branch_id"?: string;
                    "client_id"?: string;
                    "created_at"?: string;
                    "id"?: string;
                    "promotion_id"?: string;
                    "promotion_type"?: Database["public"]['Enums']["promotion_type"];
                    "usage_data"?: NonNullable<Json>;
                    "used_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_promotion_usage_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_promotion_usage_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_promotion_usage_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_promotion_usage_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_promotion_usage_promotion_id_fkey";
                        columns: [
                            "promotion_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branch_promotions";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_referrals": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "id": string;
                    "referred_booking_id": string | null;
                    "referred_id": string;
                    "referrer_bonus_used": boolean;
                    "referrer_booking_id": string | null;
                    "referrer_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string;
                    "id"?: string;
                    "referred_booking_id"?: string | null;
                    "referred_id": string;
                    "referrer_bonus_used"?: boolean;
                    "referrer_booking_id"?: string | null;
                    "referrer_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "id"?: string;
                    "referred_booking_id"?: string | null;
                    "referred_id"?: string;
                    "referrer_bonus_used"?: boolean;
                    "referrer_booking_id"?: string | null;
                    "referrer_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_referrals_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_referrals_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_referrals_referred_booking_id_fkey";
                        columns: [
                            "referred_booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_referrals_referred_id_fkey";
                        columns: [
                            "referred_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_referrals_referrer_booking_id_fkey";
                        columns: [
                            "referrer_booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_referrals_referrer_id_fkey";
                        columns: [
                            "referrer_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_visit_package_uses": {
                Row: {
                    "booking_id": string | null;
                    "client_visit_package_id": string;
                    "id": string;
                    "revert_reason": string | null;
                    "reverted_at": string | null;
                    "reverted_by": string | null;
                    "status_correction": boolean;
                    "used_at": string;
                    "visit_amount": number | null;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id"?: string | null;
                    "client_visit_package_id": string;
                    "id"?: string;
                    "revert_reason"?: string | null;
                    "reverted_at"?: string | null;
                    "reverted_by"?: string | null;
                    "status_correction"?: boolean;
                    "used_at"?: string;
                    "visit_amount"?: number | null;
                };
                Update: {
                    "booking_id"?: string | null;
                    "client_visit_package_id"?: string;
                    "id"?: string;
                    "revert_reason"?: string | null;
                    "reverted_at"?: string | null;
                    "reverted_by"?: string | null;
                    "status_correction"?: boolean;
                    "used_at"?: string;
                    "visit_amount"?: number | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_visit_package_uses_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_visit_package_uses_client_visit_package_id_fkey";
                        columns: [
                            "client_visit_package_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "client_visit_packages";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_visit_package_uses_reverted_by_fkey";
                        columns: [
                            "reverted_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "client_visit_packages": {
                Row: {
                    "branch_id": string | null;
                    "branch_ids": (string)[] | null;
                    "cancel_reason": string | null;
                    "cancel_request_id": string | null;
                    "cancelled_at": string | null;
                    "cancelled_by": string | null;
                    "client_id": string | null;
                    "client_name": string | null;
                    "created_at": string;
                    "discount_type": Database["public"]['Enums']["visit_package_discount_type"];
                    "discount_value": number;
                    "id": string;
                    "kind": string;
                    "payment_method": string | null;
                    "plan_id": string;
                    "plan_name_en": string | null;
                    "plan_name_ky": string | null;
                    "plan_name_ru": string;
                    "purchased_at": string;
                    "refund_amount": number | null;
                    "remaining_visits": number;
                    "request_id": string | null;
                    "sale_price": number | null;
                    "service_id": string | null;
                    "sold_by": string | null;
                    "valid_until": string;
                    "visits_total": number | null;
                };
                ComputedFields: never;
                Insert: {
                    "branch_id"?: string | null;
                    "branch_ids"?: (string)[] | null;
                    "cancel_reason"?: string | null;
                    "cancel_request_id"?: string | null;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "client_id"?: string | null;
                    "client_name"?: string | null;
                    "created_at"?: string;
                    "discount_type": Database["public"]['Enums']["visit_package_discount_type"];
                    "discount_value": number;
                    "id"?: string;
                    "kind": string;
                    "payment_method"?: string | null;
                    "plan_id": string;
                    "plan_name_en"?: string | null;
                    "plan_name_ky"?: string | null;
                    "plan_name_ru": string;
                    "purchased_at"?: string;
                    "refund_amount"?: number | null;
                    "remaining_visits": number;
                    "request_id"?: string | null;
                    "sale_price"?: number | null;
                    "service_id"?: string | null;
                    "sold_by"?: string | null;
                    "valid_until": string;
                    "visits_total"?: number | null;
                };
                Update: {
                    "branch_id"?: string | null;
                    "branch_ids"?: (string)[] | null;
                    "cancel_reason"?: string | null;
                    "cancel_request_id"?: string | null;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "client_id"?: string | null;
                    "client_name"?: string | null;
                    "created_at"?: string;
                    "discount_type"?: Database["public"]['Enums']["visit_package_discount_type"];
                    "discount_value"?: number;
                    "id"?: string;
                    "kind"?: string;
                    "payment_method"?: string | null;
                    "plan_id"?: string;
                    "plan_name_en"?: string | null;
                    "plan_name_ky"?: string | null;
                    "plan_name_ru"?: string;
                    "purchased_at"?: string;
                    "refund_amount"?: number | null;
                    "remaining_visits"?: number;
                    "request_id"?: string | null;
                    "sale_price"?: number | null;
                    "service_id"?: string | null;
                    "sold_by"?: string | null;
                    "valid_until"?: string;
                    "visits_total"?: number | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "client_visit_packages_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_visit_packages_cancelled_by_fkey";
                        columns: [
                            "cancelled_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_visit_packages_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_visit_packages_plan_id_fkey";
                        columns: [
                            "plan_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "visit_package_plans";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "client_visit_packages_sold_by_fkey";
                        columns: [
                            "sold_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "cron_executions": {
                Row: {
                    "completed_at": string | null;
                    "error_code": string | null;
                    "http_status": number | null;
                    "id": string;
                    "job": string;
                    "outcome": string;
                    "started_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "completed_at"?: string | null;
                    "error_code"?: string | null;
                    "http_status"?: number | null;
                    "id": string;
                    "job": string;
                    "outcome"?: string;
                    "started_at"?: string;
                };
                Update: {
                    "completed_at"?: string | null;
                    "error_code"?: string | null;
                    "http_status"?: number | null;
                    "id"?: string;
                    "job"?: string;
                    "outcome"?: string;
                    "started_at"?: string;
                };
                Relationships: [
                ];
            };
            "day_off_branch_locks": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "day_off_branch_locks_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "day_off_branch_locks_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "day_off_notification_outbox": {
                Row: {
                    "attempts": number;
                    "biz_id": string;
                    "claim_id": string | null;
                    "created_at": string;
                    "dedupe_key": string;
                    "event": string;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "payload": NonNullable<Json>;
                    "recipient_user_ids": (string)[];
                    "sent_at": string | null;
                    "sent_user_ids": (string)[];
                    "status": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "biz_id": string;
                    "claim_id"?: string | null;
                    "created_at"?: string;
                    "dedupe_key": string;
                    "event": string;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "payload"?: NonNullable<Json>;
                    "recipient_user_ids"?: (string)[];
                    "sent_at"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "status"?: string;
                    "updated_at"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "biz_id"?: string;
                    "claim_id"?: string | null;
                    "created_at"?: string;
                    "dedupe_key"?: string;
                    "event"?: string;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "payload"?: NonNullable<Json>;
                    "recipient_user_ids"?: (string)[];
                    "sent_at"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "status"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "day_off_notification_outbox_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "day_off_notification_outbox_claim_id_fkey";
                        columns: [
                            "claim_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_day_off_claims";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "day_off_places": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "claim_id": string;
                    "day": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "claim_id": string;
                    "day": string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "claim_id"?: string;
                    "day"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "day_off_places_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "day_off_places_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "day_off_places_claim_id_fkey";
                        columns: [
                            "claim_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_day_off_claims";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "day_off_settings": {
                Row: {
                    "biz_id": string;
                    "default_mode": string;
                    "default_quota": number;
                    "enabled": boolean;
                    "opens_at": string;
                    "updated_at": string;
                    "updated_by": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "default_mode"?: string;
                    "default_quota"?: number;
                    "enabled"?: boolean;
                    "opens_at"?: string;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "default_mode"?: string;
                    "default_quota"?: number;
                    "enabled"?: boolean;
                    "opens_at"?: string;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "day_off_settings_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_businesses": {
                Row: {
                    "biz_id": string;
                    "enabled_at": string;
                    "enabled_by": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "enabled_at"?: string;
                    "enabled_by"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "enabled_at"?: string;
                    "enabled_by"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_businesses_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_businesses_enabled_by_fkey";
                        columns: [
                            "enabled_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_codes": {
                Row: {
                    "code_hash": string;
                    "created_at": string;
                    "device_id": string;
                    "number": number;
                    "refused_at": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "code_hash": string;
                    "created_at"?: string;
                    "device_id": string;
                    "number": number;
                    "refused_at"?: string | null;
                };
                Update: {
                    "code_hash"?: string;
                    "created_at"?: string;
                    "device_id"?: string;
                    "number"?: number;
                    "refused_at"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_codes_device_id_fkey";
                        columns: [
                            "device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_device_keys": {
                Row: {
                    "device_id": string;
                    "issued_at": string;
                    "key_hash": string;
                    "replaced_at": string | null;
                    "used_at": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "device_id": string;
                    "issued_at"?: string;
                    "key_hash": string;
                    "replaced_at"?: string | null;
                    "used_at"?: string | null;
                };
                Update: {
                    "device_id"?: string;
                    "issued_at"?: string;
                    "key_hash"?: string;
                    "replaced_at"?: string | null;
                    "used_at"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_device_keys_device_id_fkey";
                        columns: [
                            "device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_devices": {
                Row: {
                    "biz_id": string;
                    "blocked_at": string | null;
                    "branch_id": string;
                    "connected_at": string;
                    "connected_by": string | null;
                    "door_page": string | null;
                    "door_seen_at": string | null;
                    "id": string;
                    "last_seen_at": string;
                    "name": string;
                    "revoke_reason": string | null;
                    "revoked_at": string | null;
                    "revoked_by": string | null;
                    "wrong_count": number;
                    "wrong_day": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "blocked_at"?: string | null;
                    "branch_id": string;
                    "connected_at"?: string;
                    "connected_by"?: string | null;
                    "door_page"?: string | null;
                    "door_seen_at"?: string | null;
                    "id"?: string;
                    "last_seen_at"?: string;
                    "name": string;
                    "revoke_reason"?: string | null;
                    "revoked_at"?: string | null;
                    "revoked_by"?: string | null;
                    "wrong_count"?: number;
                    "wrong_day"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "blocked_at"?: string | null;
                    "branch_id"?: string;
                    "connected_at"?: string;
                    "connected_by"?: string | null;
                    "door_page"?: string | null;
                    "door_seen_at"?: string | null;
                    "id"?: string;
                    "last_seen_at"?: string;
                    "name"?: string;
                    "revoke_reason"?: string | null;
                    "revoked_at"?: string | null;
                    "revoked_by"?: string | null;
                    "wrong_count"?: number;
                    "wrong_day"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_devices_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_devices_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_devices_connected_by_fkey";
                        columns: [
                            "connected_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_devices_revoked_by_fkey";
                        columns: [
                            "revoked_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_log": {
                Row: {
                    "action": string;
                    "actor_id": string | null;
                    "biz_id": string;
                    "created_at": string;
                    "device_id": string | null;
                    "id": string;
                    "target_user_id": string | null;
                    "tell_at": string | null;
                    "tell_attempts": number;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor_id"?: string | null;
                    "biz_id": string;
                    "created_at"?: string;
                    "device_id"?: string | null;
                    "id"?: string;
                    "target_user_id"?: string | null;
                    "tell_at"?: string | null;
                    "tell_attempts"?: number;
                };
                Update: {
                    "action"?: string;
                    "actor_id"?: string | null;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "device_id"?: string | null;
                    "id"?: string;
                    "target_user_id"?: string | null;
                    "tell_at"?: string | null;
                    "tell_attempts"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_log_actor_id_fkey";
                        columns: [
                            "actor_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_log_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_log_device_id_fkey";
                        columns: [
                            "device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_log_target_user_id_fkey";
                        columns: [
                            "target_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_pairings": {
                Row: {
                    "approved_at": string | null;
                    "approved_by": string | null;
                    "asked_at": string;
                    "biz_id": string | null;
                    "branch_id": string | null;
                    "claim_hash": string;
                    "code_hash": string;
                    "created_at": string;
                    "device_id": string | null;
                    "expires_at": string;
                    "name": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "approved_at"?: string | null;
                    "approved_by"?: string | null;
                    "asked_at"?: string;
                    "biz_id"?: string | null;
                    "branch_id"?: string | null;
                    "claim_hash": string;
                    "code_hash": string;
                    "created_at"?: string;
                    "device_id"?: string | null;
                    "expires_at"?: string;
                    "name"?: string | null;
                };
                Update: {
                    "approved_at"?: string | null;
                    "approved_by"?: string | null;
                    "asked_at"?: string;
                    "biz_id"?: string | null;
                    "branch_id"?: string | null;
                    "claim_hash"?: string;
                    "code_hash"?: string;
                    "created_at"?: string;
                    "device_id"?: string | null;
                    "expires_at"?: string;
                    "name"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_pairings_approved_by_fkey";
                        columns: [
                            "approved_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_pairings_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_pairings_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_pairings_device_id_fkey";
                        columns: [
                            "device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_people": {
                Row: {
                    "added_at": string;
                    "added_by": string | null;
                    "branch_id": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "added_at"?: string;
                    "added_by"?: string | null;
                    "branch_id": string;
                    "user_id": string;
                };
                Update: {
                    "added_at"?: string;
                    "added_by"?: string | null;
                    "branch_id"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_people_added_by_fkey";
                        columns: [
                            "added_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_people_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_people_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_pins": {
                Row: {
                    "biz_id": string;
                    "closed_at": string | null;
                    "failures": number;
                    "paused_until": string | null;
                    "pin_hash": string;
                    "secret_label": string;
                    "set_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "closed_at"?: string | null;
                    "failures"?: number;
                    "paused_until"?: string | null;
                    "pin_hash": string;
                    "secret_label": string;
                    "set_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "closed_at"?: string | null;
                    "failures"?: number;
                    "paused_until"?: string | null;
                    "pin_hash"?: string;
                    "secret_label"?: string;
                    "set_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_pins_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_pins_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_unlocks": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "device_id": string;
                    "end_reason": string | null;
                    "ended_at": string | null;
                    "id": string;
                    "last_action_at": string | null;
                    "locale": string | null;
                    "offered_at": string | null;
                    "opened_at": string | null;
                    "pin_set_at": string | null;
                    "requested_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "device_id": string;
                    "end_reason"?: string | null;
                    "ended_at"?: string | null;
                    "id"?: string;
                    "last_action_at"?: string | null;
                    "locale"?: string | null;
                    "offered_at"?: string | null;
                    "opened_at"?: string | null;
                    "pin_set_at"?: string | null;
                    "requested_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "device_id"?: string;
                    "end_reason"?: string | null;
                    "ended_at"?: string | null;
                    "id"?: string;
                    "last_action_at"?: string | null;
                    "locale"?: string | null;
                    "offered_at"?: string | null;
                    "opened_at"?: string | null;
                    "pin_set_at"?: string | null;
                    "requested_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_unlocks_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_unlocks_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_unlocks_device_id_fkey";
                        columns: [
                            "device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_unlocks_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "desk_visits": {
                Row: {
                    "device_id": string;
                    "end_reason": string | null;
                    "ended_at": string | null;
                    "id": string;
                    "last_action_at": string;
                    "locale": string;
                    "offered_at": string | null;
                    "opened_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "device_id": string;
                    "end_reason"?: string | null;
                    "ended_at"?: string | null;
                    "id"?: string;
                    "last_action_at"?: string;
                    "locale": string;
                    "offered_at"?: string | null;
                    "opened_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "device_id"?: string;
                    "end_reason"?: string | null;
                    "ended_at"?: string | null;
                    "id"?: string;
                    "last_action_at"?: string;
                    "locale"?: string;
                    "offered_at"?: string | null;
                    "opened_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "desk_visits_device_id_fkey";
                        columns: [
                            "device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "desk_visits_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "finance_settings_audit_log": {
                Row: {
                    "biz_id": string;
                    "changed_at": string;
                    "changed_by_user_id": string | null;
                    "field_changes": NonNullable<Json>;
                    "id": string;
                    "message": string | null;
                    "staff_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "changed_at"?: string;
                    "changed_by_user_id"?: string | null;
                    "field_changes"?: NonNullable<Json>;
                    "id"?: string;
                    "message"?: string | null;
                    "staff_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "changed_at"?: string;
                    "changed_by_user_id"?: string | null;
                    "field_changes"?: NonNullable<Json>;
                    "id"?: string;
                    "message"?: string | null;
                    "staff_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "finance_settings_audit_log_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "finance_settings_audit_log_changed_by_user_id_fkey";
                        columns: [
                            "changed_by_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "finance_settings_audit_log_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "funnel_events": {
                Row: {
                    "biz_id": string;
                    "booking_id": string | null;
                    "branch_id": string | null;
                    "created_at": string;
                    "event_type": string;
                    "id": string;
                    "metadata": Json | null;
                    "referrer": string | null;
                    "service_id": string | null;
                    "session_id": string;
                    "slot_start_at": string | null;
                    "source": string;
                    "staff_id": string | null;
                    "user_agent": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_id"?: string | null;
                    "branch_id"?: string | null;
                    "created_at"?: string;
                    "event_type": string;
                    "id"?: string;
                    "metadata"?: Json | null;
                    "referrer"?: string | null;
                    "service_id"?: string | null;
                    "session_id": string;
                    "slot_start_at"?: string | null;
                    "source": string;
                    "staff_id"?: string | null;
                    "user_agent"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_id"?: string | null;
                    "branch_id"?: string | null;
                    "created_at"?: string;
                    "event_type"?: string;
                    "id"?: string;
                    "metadata"?: Json | null;
                    "referrer"?: string | null;
                    "service_id"?: string | null;
                    "session_id"?: string;
                    "slot_start_at"?: string | null;
                    "source"?: string;
                    "staff_id"?: string | null;
                    "user_agent"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "funnel_events_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "gift_certificate_events": {
                Row: {
                    "actor_id": string | null;
                    "amount": number | null;
                    "at": string;
                    "certificate_id": string;
                    "id": number;
                    "kind": string;
                    "staff_id": string | null;
                    "valid_until": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "actor_id"?: string | null;
                    "amount"?: number | null;
                    "at"?: string;
                    "certificate_id": string;
                    "id"?: never;
                    "kind": string;
                    "staff_id"?: string | null;
                    "valid_until"?: string | null;
                };
                Update: {
                    "actor_id"?: string | null;
                    "amount"?: number | null;
                    "at"?: string;
                    "certificate_id"?: string;
                    "id"?: never;
                    "kind"?: string;
                    "staff_id"?: string | null;
                    "valid_until"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "gift_certificate_events_actor_id_fkey";
                        columns: [
                            "actor_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "gift_certificate_events_certificate_id_fkey";
                        columns: [
                            "certificate_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "gift_certificates";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "gift_certificate_events_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "gift_certificates": {
                Row: {
                    "amount": number;
                    "biz_id": string;
                    "branch_id": string | null;
                    "cancel_reason": string | null;
                    "cancelled_at": string | null;
                    "cancelled_by": string | null;
                    "code": string;
                    "giver_name": string | null;
                    "id": string;
                    "payment_method": string;
                    "recipient_name": string | null;
                    "refund_amount": number | null;
                    "request_id": string;
                    "sold_at": string;
                    "sold_by": string | null;
                    "valid_until": string;
                    "version": number;
                };
                ComputedFields: never;
                Insert: {
                    "amount": number;
                    "biz_id": string;
                    "branch_id"?: string | null;
                    "cancel_reason"?: string | null;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "code": string;
                    "giver_name"?: string | null;
                    "id"?: string;
                    "payment_method": string;
                    "recipient_name"?: string | null;
                    "refund_amount"?: number | null;
                    "request_id": string;
                    "sold_at"?: string;
                    "sold_by"?: string | null;
                    "valid_until": string;
                    "version"?: number;
                };
                Update: {
                    "amount"?: number;
                    "biz_id"?: string;
                    "branch_id"?: string | null;
                    "cancel_reason"?: string | null;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "code"?: string;
                    "giver_name"?: string | null;
                    "id"?: string;
                    "payment_method"?: string;
                    "recipient_name"?: string | null;
                    "refund_amount"?: number | null;
                    "request_id"?: string;
                    "sold_at"?: string;
                    "sold_by"?: string | null;
                    "valid_until"?: string;
                    "version"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "gift_certificates_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "gift_certificates_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "gift_certificates_cancelled_by_fkey";
                        columns: [
                            "cancelled_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "gift_certificates_sold_by_fkey";
                        columns: [
                            "sold_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "home_assistant_usage": {
                Row: {
                    "cost_micro_usd": number;
                    "day": string;
                    "messages": number;
                };
                ComputedFields: never;
                Insert: {
                    "cost_micro_usd"?: number;
                    "day": string;
                    "messages"?: number;
                };
                Update: {
                    "cost_micro_usd"?: number;
                    "day"?: string;
                    "messages"?: number;
                };
                Relationships: [
                ];
            };
            "mobile_session_grants": {
                Row: {
                    "code_challenge": string;
                    "code_hash": string;
                    "consumed_at": string | null;
                    "created_at": string;
                    "expires_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "code_challenge": string;
                    "code_hash": string;
                    "consumed_at"?: string | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "code_challenge"?: string;
                    "code_hash"?: string;
                    "consumed_at"?: string | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "mobile_session_grants_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "profiles": {
                Row: {
                    "audience": string | null;
                    "full_name": string | null;
                    "id": string;
                    "notify_email": boolean | null;
                    "notify_sms": boolean | null;
                    "notify_telegram": boolean | null;
                    "notify_whatsapp": boolean | null;
                    "phone": string | null;
                    "preferred_locale": string | null;
                    "telegram_closed_at": string | null;
                    "telegram_id": number | null;
                    "telegram_photo_url": string | null;
                    "telegram_username": string | null;
                    "telegram_verified": boolean | null;
                    "whatsapp_phone": string | null;
                    "whatsapp_verified": boolean | null;
                    "yandex_id": string | null;
                    "yandex_username": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "audience"?: string | null;
                    "full_name"?: string | null;
                    "id": string;
                    "notify_email"?: boolean | null;
                    "notify_sms"?: boolean | null;
                    "notify_telegram"?: boolean | null;
                    "notify_whatsapp"?: boolean | null;
                    "phone"?: string | null;
                    "preferred_locale"?: string | null;
                    "telegram_closed_at"?: string | null;
                    "telegram_id"?: number | null;
                    "telegram_photo_url"?: string | null;
                    "telegram_username"?: string | null;
                    "telegram_verified"?: boolean | null;
                    "whatsapp_phone"?: string | null;
                    "whatsapp_verified"?: boolean | null;
                    "yandex_id"?: string | null;
                    "yandex_username"?: string | null;
                };
                Update: {
                    "audience"?: string | null;
                    "full_name"?: string | null;
                    "id"?: string;
                    "notify_email"?: boolean | null;
                    "notify_sms"?: boolean | null;
                    "notify_telegram"?: boolean | null;
                    "notify_whatsapp"?: boolean | null;
                    "phone"?: string | null;
                    "preferred_locale"?: string | null;
                    "telegram_closed_at"?: string | null;
                    "telegram_id"?: number | null;
                    "telegram_photo_url"?: string | null;
                    "telegram_username"?: string | null;
                    "telegram_verified"?: boolean | null;
                    "whatsapp_phone"?: string | null;
                    "whatsapp_verified"?: boolean | null;
                    "yandex_id"?: string | null;
                    "yandex_username"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "profiles_id_fkey";
                        columns: [
                            "id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "promotion_section_stops": {
                Row: {
                    "promotion_id": string;
                    "stopped_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "promotion_id": string;
                    "stopped_at": string;
                };
                Update: {
                    "promotion_id"?: string;
                    "stopped_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "promotion_section_stops_promotion_id_fkey";
                        columns: [
                            "promotion_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "branch_promotions";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "promotion_use_reverts": {
                Row: {
                    "biz_id": string;
                    "booking_id": string;
                    "client_id": string | null;
                    "id": string;
                    "promotion_applied": NonNullable<Json>;
                    "promotion_id": string | null;
                    "reason": string;
                    "reverted_at": string;
                    "reverted_by": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_id": string;
                    "client_id"?: string | null;
                    "id"?: string;
                    "promotion_applied": NonNullable<Json>;
                    "promotion_id"?: string | null;
                    "reason": string;
                    "reverted_at"?: string;
                    "reverted_by": string;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_id"?: string;
                    "client_id"?: string | null;
                    "id"?: string;
                    "promotion_applied"?: NonNullable<Json>;
                    "promotion_id"?: string | null;
                    "reason"?: string;
                    "reverted_at"?: string;
                    "reverted_by"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "promotion_use_reverts_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "promotion_use_reverts_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "push_tokens": {
                Row: {
                    "created_at": string;
                    "device_name": string | null;
                    "id": string;
                    "last_error": string | null;
                    "platform": string;
                    "token": string;
                    "updated_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "device_name"?: string | null;
                    "id"?: string;
                    "last_error"?: string | null;
                    "platform": string;
                    "token": string;
                    "updated_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "created_at"?: string;
                    "device_name"?: string | null;
                    "id"?: string;
                    "last_error"?: string | null;
                    "platform"?: string;
                    "token"?: string;
                    "updated_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "push_tokens_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "ranking_config": {
                Row: {
                    "id": boolean;
                    "min_participants": number;
                    "month_min_reviews": number;
                    "prior_weight": number;
                    "returning_weight": number;
                    "starts_from": string;
                    "top_size": number;
                    "updated_at": string;
                    "updated_by": string | null;
                    "year_min_reviews": number;
                };
                ComputedFields: never;
                Insert: {
                    "id"?: boolean;
                    "min_participants"?: number;
                    "month_min_reviews"?: number;
                    "prior_weight"?: number;
                    "returning_weight"?: number;
                    "starts_from"?: string;
                    "top_size"?: number;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                    "year_min_reviews"?: number;
                };
                Update: {
                    "id"?: boolean;
                    "min_participants"?: number;
                    "month_min_reviews"?: number;
                    "prior_weight"?: number;
                    "returning_weight"?: number;
                    "starts_from"?: string;
                    "top_size"?: number;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                    "year_min_reviews"?: number;
                };
                Relationships: [
                ];
            };
            "rating_biz_config": {
                Row: {
                    "biz_id": string;
                    "category_slug": string | null;
                    "created_at": string;
                    "id": string;
                    "is_active": boolean;
                    "staff_discipline_weight": number;
                    "staff_loyalty_weight": number;
                    "staff_productivity_weight": number;
                    "staff_reviews_weight": number;
                    "updated_at": string;
                    "valid_from": string;
                    "window_days": number;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "category_slug"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "is_active"?: boolean;
                    "staff_discipline_weight": number;
                    "staff_loyalty_weight": number;
                    "staff_productivity_weight": number;
                    "staff_reviews_weight": number;
                    "updated_at"?: string;
                    "valid_from"?: string;
                    "window_days": number;
                };
                Update: {
                    "biz_id"?: string;
                    "category_slug"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "is_active"?: boolean;
                    "staff_discipline_weight"?: number;
                    "staff_loyalty_weight"?: number;
                    "staff_productivity_weight"?: number;
                    "staff_reviews_weight"?: number;
                    "updated_at"?: string;
                    "valid_from"?: string;
                    "window_days"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "rating_biz_config_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "rating_global_config": {
                Row: {
                    "created_at": string;
                    "id": string;
                    "is_active": boolean;
                    "staff_discipline_weight": number;
                    "staff_loyalty_weight": number;
                    "staff_productivity_weight": number;
                    "staff_reviews_weight": number;
                    "updated_at": string;
                    "valid_from": string;
                    "window_days": number;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "id"?: string;
                    "is_active"?: boolean;
                    "staff_discipline_weight"?: number;
                    "staff_loyalty_weight"?: number;
                    "staff_productivity_weight"?: number;
                    "staff_reviews_weight"?: number;
                    "updated_at"?: string;
                    "valid_from"?: string;
                    "window_days"?: number;
                };
                Update: {
                    "created_at"?: string;
                    "id"?: string;
                    "is_active"?: boolean;
                    "staff_discipline_weight"?: number;
                    "staff_loyalty_weight"?: number;
                    "staff_productivity_weight"?: number;
                    "staff_reviews_weight"?: number;
                    "updated_at"?: string;
                    "valid_from"?: string;
                    "window_days"?: number;
                };
                Relationships: [
                ];
            };
            "rating_jobs": {
                Row: {
                    "created_at": string;
                    "created_by": string | null;
                    "date_from": string;
                    "date_to": string;
                    "error_message": string | null;
                    "error_summary": Json | null;
                    "finished_at": string | null;
                    "id": string;
                    "processed_days": number;
                    "scope": string;
                    "started_at": string | null;
                    "status": string;
                    "total_days": number;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "date_from": string;
                    "date_to": string;
                    "error_message"?: string | null;
                    "error_summary"?: Json | null;
                    "finished_at"?: string | null;
                    "id"?: string;
                    "processed_days"?: number;
                    "scope"?: string;
                    "started_at"?: string | null;
                    "status"?: string;
                    "total_days"?: number;
                };
                Update: {
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "date_from"?: string;
                    "date_to"?: string;
                    "error_message"?: string | null;
                    "error_summary"?: Json | null;
                    "finished_at"?: string | null;
                    "id"?: string;
                    "processed_days"?: number;
                    "scope"?: string;
                    "started_at"?: string | null;
                    "status"?: string;
                    "total_days"?: number;
                };
                Relationships: [
                ];
            };
            "rating_manual_recalc_log": {
                Row: {
                    "action": string;
                    "created_at": string;
                    "date_from": string | null;
                    "date_to": string | null;
                    "entity_id": string;
                    "entity_type": string;
                    "error_message": string | null;
                    "id": string;
                    "status": string;
                    "user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "created_at"?: string;
                    "date_from"?: string | null;
                    "date_to"?: string | null;
                    "entity_id": string;
                    "entity_type": string;
                    "error_message"?: string | null;
                    "id"?: string;
                    "status": string;
                    "user_id"?: string | null;
                };
                Update: {
                    "action"?: string;
                    "created_at"?: string;
                    "date_from"?: string | null;
                    "date_to"?: string | null;
                    "entity_id"?: string;
                    "entity_type"?: string;
                    "error_message"?: string | null;
                    "id"?: string;
                    "status"?: string;
                    "user_id"?: string | null;
                };
                Relationships: [
                ];
            };
            "rating_recalc_errors": {
                Row: {
                    "created_at": string;
                    "entity_id": string;
                    "entity_type": string;
                    "error_message": string;
                    "id": string;
                    "metric_date": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "entity_id": string;
                    "entity_type": string;
                    "error_message": string;
                    "id"?: string;
                    "metric_date": string;
                };
                Update: {
                    "created_at"?: string;
                    "entity_id"?: string;
                    "entity_type"?: string;
                    "error_message"?: string;
                    "id"?: string;
                    "metric_date"?: string;
                };
                Relationships: [
                ];
            };
            "return_reminder_opt_outs": {
                Row: {
                    "biz_id": string | null;
                    "client_id": string | null;
                    "created_at": string;
                    "id": string;
                    "phone": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id"?: string | null;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "phone"?: string | null;
                };
                Update: {
                    "biz_id"?: string | null;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "phone"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "return_reminder_opt_outs_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "return_reminder_opt_outs_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "return_reminder_tokens": {
                Row: {
                    "booking_id": string;
                    "created_at": string;
                    "expires_at": string;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id": string;
                    "created_at"?: string;
                    "expires_at": string;
                    "token_hash": string;
                };
                Update: {
                    "booking_id"?: string;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "token_hash"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "return_reminder_tokens_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "review_request_opt_outs": {
                Row: {
                    "client_id": string | null;
                    "created_at": string;
                    "id": string;
                    "phone": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "phone"?: string | null;
                };
                Update: {
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "phone"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "review_request_opt_outs_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "review_request_tokens": {
                Row: {
                    "booking_id": string;
                    "created_at": string;
                    "expires_at": string;
                    "opened_at": string | null;
                    "token_hash": string;
                    "used_at": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id": string;
                    "created_at"?: string;
                    "expires_at": string;
                    "opened_at"?: string | null;
                    "token_hash": string;
                    "used_at"?: string | null;
                };
                Update: {
                    "booking_id"?: string;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "opened_at"?: string | null;
                    "token_hash"?: string;
                    "used_at"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "review_request_tokens_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "reviews": {
                Row: {
                    "booking_id": string;
                    "client_id": string | null;
                    "comment": string | null;
                    "created_at": string;
                    "guest_phone": string | null;
                    "id": string;
                    "rating": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "booking_id": string;
                    "client_id"?: string | null;
                    "comment"?: string | null;
                    "created_at"?: string;
                    "guest_phone"?: string | null;
                    "id"?: string;
                    "rating": number;
                    "updated_at"?: string;
                };
                Update: {
                    "booking_id"?: string;
                    "client_id"?: string | null;
                    "comment"?: string | null;
                    "created_at"?: string;
                    "guest_phone"?: string | null;
                    "id"?: string;
                    "rating"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "reviews_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "roles": {
                Row: {
                    "created_at": string | null;
                    "description": string | null;
                    "id": string;
                    "is_system": boolean | null;
                    "key": string;
                    "name": string;
                    "scope": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string | null;
                    "description"?: string | null;
                    "id"?: string;
                    "is_system"?: boolean | null;
                    "key": string;
                    "name": string;
                    "scope"?: string;
                };
                Update: {
                    "created_at"?: string | null;
                    "description"?: string | null;
                    "id"?: string;
                    "is_system"?: boolean | null;
                    "key"?: string;
                    "name"?: string;
                    "scope"?: string;
                };
                Relationships: [
                ];
            };
            "service_staff": {
                Row: {
                    "is_active": boolean;
                    "service_id": string;
                    "staff_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "is_active"?: boolean;
                    "service_id": string;
                    "staff_id": string;
                };
                Update: {
                    "is_active"?: boolean;
                    "service_id"?: string;
                    "staff_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "service_staff_service_id_fkey";
                        columns: [
                            "service_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "services";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "service_staff_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "services": {
                Row: {
                    "active": boolean | null;
                    "audience": string;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string | null;
                    "duration_min": number;
                    "id": string;
                    "name_en": string | null;
                    "name_ky": string | null;
                    "name_ru": string;
                    "price_from": number;
                    "price_to": number;
                    "return_after_days": number | null;
                    "return_reminder_mode": string;
                    "specialty_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "active"?: boolean | null;
                    "audience"?: string;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string | null;
                    "duration_min": number;
                    "id"?: string;
                    "name_en"?: string | null;
                    "name_ky"?: string | null;
                    "name_ru": string;
                    "price_from": number;
                    "price_to": number;
                    "return_after_days"?: number | null;
                    "return_reminder_mode"?: string;
                    "specialty_id"?: string | null;
                };
                Update: {
                    "active"?: boolean | null;
                    "audience"?: string;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string | null;
                    "duration_min"?: number;
                    "id"?: string;
                    "name_en"?: string | null;
                    "name_ky"?: string | null;
                    "name_ru"?: string;
                    "price_from"?: number;
                    "price_to"?: number;
                    "return_after_days"?: number | null;
                    "return_reminder_mode"?: string;
                    "specialty_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "services_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "services_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "services_specialty_id_fkey";
                        columns: [
                            "specialty_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "specialties";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "shift_notification_outbox": {
                Row: {
                    "attempts": number;
                    "biz_id": string;
                    "created_at": string;
                    "event": string;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "recipient_user_ids": (string)[];
                    "sent_at": string | null;
                    "sent_user_ids": (string)[];
                    "shift_id": string;
                    "status": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "biz_id": string;
                    "created_at"?: string;
                    "event": string;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "recipient_user_ids"?: (string)[];
                    "sent_at"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "shift_id": string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "event"?: string;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "recipient_user_ids"?: (string)[];
                    "sent_at"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "shift_id"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "shift_notification_outbox_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "shift_notification_outbox_shift_id_fkey";
                        columns: [
                            "shift_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_shifts";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "spatial_ref_sys": {
                Row: {
                    "auth_name": string | null;
                    "auth_srid": number | null;
                    "proj4text": string | null;
                    "srid": number;
                    "srtext": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "auth_name"?: string | null;
                    "auth_srid"?: number | null;
                    "proj4text"?: string | null;
                    "srid": number;
                    "srtext"?: string | null;
                };
                Update: {
                    "auth_name"?: string | null;
                    "auth_srid"?: number | null;
                    "proj4text"?: string | null;
                    "srid"?: number;
                    "srtext"?: string | null;
                };
                Relationships: [
                ];
            };
            "specialties": {
                Row: {
                    "created_at": string;
                    "id": string;
                    "name_en": string;
                    "name_ky": string;
                    "name_ru": string;
                    "slug": string;
                    "sort": number;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "id"?: string;
                    "name_en": string;
                    "name_ky": string;
                    "name_ru": string;
                    "slug": string;
                    "sort"?: number;
                };
                Update: {
                    "created_at"?: string;
                    "id"?: string;
                    "name_en"?: string;
                    "name_ky"?: string;
                    "name_ru"?: string;
                    "slug"?: string;
                    "sort"?: number;
                };
                Relationships: [
                ];
            };
            "staff": {
                Row: {
                    "avatar_url": string | null;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string | null;
                    "email": string | null;
                    "full_name": string;
                    "hourly_rate": number | null;
                    "id": string;
                    "is_active": boolean | null;
                    "last_rating_recalculated_at": string | null;
                    "online_pinned": boolean;
                    "percent_master": number;
                    "percent_salon": number;
                    "phone": string | null;
                    "ranking_opt_in": boolean;
                    "rating_score": number | null;
                    "rating_updated_at": string | null;
                    "review_avg": number | null;
                    "review_count": number;
                    "skills": (string)[] | null;
                    "user_id": string | null;
                    "walk_in_enabled": boolean;
                };
                ComputedFields: never;
                Insert: {
                    "avatar_url"?: string | null;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string | null;
                    "email"?: string | null;
                    "full_name": string;
                    "hourly_rate"?: number | null;
                    "id"?: string;
                    "is_active"?: boolean | null;
                    "last_rating_recalculated_at"?: string | null;
                    "online_pinned"?: boolean;
                    "percent_master"?: number;
                    "percent_salon"?: number;
                    "phone"?: string | null;
                    "ranking_opt_in"?: boolean;
                    "rating_score"?: number | null;
                    "rating_updated_at"?: string | null;
                    "review_avg"?: number | null;
                    "review_count"?: number;
                    "skills"?: (string)[] | null;
                    "user_id"?: string | null;
                    "walk_in_enabled"?: boolean;
                };
                Update: {
                    "avatar_url"?: string | null;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string | null;
                    "email"?: string | null;
                    "full_name"?: string;
                    "hourly_rate"?: number | null;
                    "id"?: string;
                    "is_active"?: boolean | null;
                    "last_rating_recalculated_at"?: string | null;
                    "online_pinned"?: boolean;
                    "percent_master"?: number;
                    "percent_salon"?: number;
                    "phone"?: string | null;
                    "ranking_opt_in"?: boolean;
                    "rating_score"?: number | null;
                    "rating_updated_at"?: string | null;
                    "review_avg"?: number | null;
                    "review_count"?: number;
                    "skills"?: (string)[] | null;
                    "user_id"?: string | null;
                    "walk_in_enabled"?: boolean;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_branch_assignments": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "id": string;
                    "staff_id": string;
                    "valid_from": string;
                    "valid_to": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "id"?: string;
                    "staff_id": string;
                    "valid_from": string;
                    "valid_to"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "id"?: string;
                    "staff_id"?: string;
                    "valid_from"?: string;
                    "valid_to"?: string | null;
                };
                Relationships: [
                ];
            };
            "staff_day_metrics": {
                Row: {
                    "avg_rating": number | null;
                    "biz_id": string;
                    "branch_id": string;
                    "clients_count": number;
                    "created_at": string;
                    "day_score": number | null;
                    "id": string;
                    "late_minutes": number;
                    "metric_date": string;
                    "returning_clients_count": number;
                    "returning_clients_ratio": number | null;
                    "revenue": number;
                    "reviews_count": number;
                    "shifts_with_late": number;
                    "staff_id": string;
                    "total_shifts": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "avg_rating"?: number | null;
                    "biz_id": string;
                    "branch_id": string;
                    "clients_count"?: number;
                    "created_at"?: string;
                    "day_score"?: number | null;
                    "id"?: string;
                    "late_minutes"?: number;
                    "metric_date": string;
                    "returning_clients_count"?: number;
                    "returning_clients_ratio"?: number | null;
                    "revenue"?: number;
                    "reviews_count"?: number;
                    "shifts_with_late"?: number;
                    "staff_id": string;
                    "total_shifts"?: number;
                    "updated_at"?: string;
                };
                Update: {
                    "avg_rating"?: number | null;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "clients_count"?: number;
                    "created_at"?: string;
                    "day_score"?: number | null;
                    "id"?: string;
                    "late_minutes"?: number;
                    "metric_date"?: string;
                    "returning_clients_count"?: number;
                    "returning_clients_ratio"?: number | null;
                    "revenue"?: number;
                    "reviews_count"?: number;
                    "shifts_with_late"?: number;
                    "staff_id"?: string;
                    "total_shifts"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_day_metrics_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_metrics_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_metrics_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_day_off_claims": {
                Row: {
                    "biz_id": string;
                    "close_reason": string | null;
                    "closed_at": string | null;
                    "closed_by": string | null;
                    "created_at": string;
                    "created_by": string;
                    "day": string;
                    "forced": boolean;
                    "id": string;
                    "source": string;
                    "staff_id": string;
                    "status": string;
                    "time_off_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "close_reason"?: string | null;
                    "closed_at"?: string | null;
                    "closed_by"?: string | null;
                    "created_at"?: string;
                    "created_by": string;
                    "day": string;
                    "forced"?: boolean;
                    "id"?: string;
                    "source": string;
                    "staff_id": string;
                    "status": string;
                    "time_off_id"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "close_reason"?: string | null;
                    "closed_at"?: string | null;
                    "closed_by"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string;
                    "day"?: string;
                    "forced"?: boolean;
                    "id"?: string;
                    "source"?: string;
                    "staff_id"?: string;
                    "status"?: string;
                    "time_off_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_day_off_claims_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_off_claims_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_off_claims_time_off_id_fkey";
                        columns: [
                            "time_off_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "staff_time_off";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_day_off_log": {
                Row: {
                    "action": string;
                    "actor": string | null;
                    "actor_is_manager": boolean;
                    "at": string;
                    "biz_id": string;
                    "claim_id": string | null;
                    "day": string | null;
                    "details": NonNullable<Json>;
                    "forced": boolean;
                    "frozen": boolean;
                    "id": number;
                    "staff_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor"?: string | null;
                    "actor_is_manager": boolean;
                    "at"?: string;
                    "biz_id": string;
                    "claim_id"?: string | null;
                    "day"?: string | null;
                    "details"?: NonNullable<Json>;
                    "forced"?: boolean;
                    "frozen"?: boolean;
                    "id"?: never;
                    "staff_id"?: string | null;
                };
                Update: {
                    "action"?: string;
                    "actor"?: string | null;
                    "actor_is_manager"?: boolean;
                    "at"?: string;
                    "biz_id"?: string;
                    "claim_id"?: string | null;
                    "day"?: string | null;
                    "details"?: NonNullable<Json>;
                    "forced"?: boolean;
                    "frozen"?: boolean;
                    "id"?: never;
                    "staff_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_day_off_log_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_off_log_claim_id_fkey";
                        columns: [
                            "claim_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_day_off_claims";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_off_log_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_day_off_profile": {
                Row: {
                    "biz_id": string;
                    "mode": string | null;
                    "quota_per_week": number | null;
                    "staff_id": string;
                    "updated_at": string;
                    "updated_by": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "mode"?: string | null;
                    "quota_per_week"?: number | null;
                    "staff_id": string;
                    "updated_at"?: string;
                    "updated_by": string;
                };
                Update: {
                    "biz_id"?: string;
                    "mode"?: string | null;
                    "quota_per_week"?: number | null;
                    "staff_id"?: string;
                    "updated_at"?: string;
                    "updated_by"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_day_off_profile_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_day_off_profile_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_finance_operation_logs": {
                Row: {
                    "after_data": Json | null;
                    "before_data": Json | null;
                    "biz_id": string;
                    "created_at": string;
                    "error_message": string | null;
                    "error_stack": string | null;
                    "id": string;
                    "ip_address": unknown;
                    "log_level": string;
                    "message": string;
                    "metadata": Json | null;
                    "operation_type": string;
                    "shift_date": string | null;
                    "shift_id": string | null;
                    "staff_id": string;
                    "user_agent": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "after_data"?: Json | null;
                    "before_data"?: Json | null;
                    "biz_id": string;
                    "created_at"?: string;
                    "error_message"?: string | null;
                    "error_stack"?: string | null;
                    "id"?: string;
                    "ip_address"?: unknown;
                    "log_level"?: string;
                    "message": string;
                    "metadata"?: Json | null;
                    "operation_type": string;
                    "shift_date"?: string | null;
                    "shift_id"?: string | null;
                    "staff_id": string;
                    "user_agent"?: string | null;
                };
                Update: {
                    "after_data"?: Json | null;
                    "before_data"?: Json | null;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "error_message"?: string | null;
                    "error_stack"?: string | null;
                    "id"?: string;
                    "ip_address"?: unknown;
                    "log_level"?: string;
                    "message"?: string;
                    "metadata"?: Json | null;
                    "operation_type"?: string;
                    "shift_date"?: string | null;
                    "shift_id"?: string | null;
                    "staff_id"?: string;
                    "user_agent"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_finance_operation_logs_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_finance_operation_logs_shift_id_fkey";
                        columns: [
                            "shift_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_shifts";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_finance_operation_logs_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_home_branch_changes": {
                Row: {
                    "biz_id": string;
                    "created_at": string;
                    "created_by": string;
                    "effective_on": string;
                    "from_branch_id": string | null;
                    "id": number;
                    "staff_id": string;
                    "to_branch_id": string;
                    "transaction_id": number;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "created_at"?: string;
                    "created_by": string;
                    "effective_on": string;
                    "from_branch_id"?: string | null;
                    "id"?: never;
                    "staff_id": string;
                    "to_branch_id": string;
                    "transaction_id"?: number;
                };
                Update: {
                    "biz_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string;
                    "effective_on"?: string;
                    "from_branch_id"?: string | null;
                    "id"?: never;
                    "staff_id"?: string;
                    "to_branch_id"?: string;
                    "transaction_id"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_home_branch_changes_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_home_branch_changes_from_branch_id_fkey";
                        columns: [
                            "from_branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_home_branch_changes_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_home_branch_changes_to_branch_id_fkey";
                        columns: [
                            "to_branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_invitation_links": {
                Row: {
                    "accepted_at": string | null;
                    "accepted_by": string | null;
                    "biz_id": string;
                    "created_at": string;
                    "created_by": string | null;
                    "expires_at": string;
                    "id": string;
                    "staff_id": string;
                    "status": string;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "accepted_at"?: string | null;
                    "accepted_by"?: string | null;
                    "biz_id": string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "expires_at"?: string;
                    "id"?: string;
                    "staff_id": string;
                    "status"?: string;
                    "token_hash": string;
                };
                Update: {
                    "accepted_at"?: string | null;
                    "accepted_by"?: string | null;
                    "biz_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "expires_at"?: string;
                    "id"?: string;
                    "staff_id"?: string;
                    "status"?: string;
                    "token_hash"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_invitation_links_accepted_by_fkey";
                        columns: [
                            "accepted_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_invitation_links_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_invitation_links_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_invitation_links_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_invitations": {
                Row: {
                    "biz_id": string;
                    "created_at": string;
                    "decided_at": string | null;
                    "id": string;
                    "invited_by": string | null;
                    "invited_user_id": string;
                    "staff_id": string;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "created_at"?: string;
                    "decided_at"?: string | null;
                    "id"?: string;
                    "invited_by"?: string | null;
                    "invited_user_id": string;
                    "staff_id": string;
                    "status"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "created_at"?: string;
                    "decided_at"?: string | null;
                    "id"?: string;
                    "invited_by"?: string | null;
                    "invited_user_id"?: string;
                    "staff_id"?: string;
                    "status"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_invitations_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_invitations_invited_by_fkey";
                        columns: [
                            "invited_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_invitations_invited_user_id_fkey";
                        columns: [
                            "invited_user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_invitations_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_payouts": {
                Row: {
                    "amount": number;
                    "biz_id": string;
                    "branch_id": string | null;
                    "created_at": string;
                    "created_by": string | null;
                    "id": string;
                    "kind": string;
                    "method": string;
                    "paid_at": string;
                    "reason": string | null;
                    "request_id": string | null;
                    "staff_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount": number;
                    "biz_id": string;
                    "branch_id"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "id"?: string;
                    "kind": string;
                    "method": string;
                    "paid_at"?: string;
                    "reason"?: string | null;
                    "request_id"?: string | null;
                    "staff_id": string;
                };
                Update: {
                    "amount"?: number;
                    "biz_id"?: string;
                    "branch_id"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "method"?: string;
                    "paid_at"?: string;
                    "reason"?: string | null;
                    "request_id"?: string | null;
                    "staff_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_payouts_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_payouts_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_payouts_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_payouts_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_ranking_groups": {
                Row: {
                    "city": string;
                    "participants": number;
                    "period_kind": string;
                    "period_start": string;
                    "published": boolean;
                    "reviews_count": number;
                    "specialty_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "city": string;
                    "participants": number;
                    "period_kind": string;
                    "period_start": string;
                    "published": boolean;
                    "reviews_count": number;
                    "specialty_id": string;
                };
                Update: {
                    "city"?: string;
                    "participants"?: number;
                    "period_kind"?: string;
                    "period_start"?: string;
                    "published"?: boolean;
                    "reviews_count"?: number;
                    "specialty_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_ranking_groups_period_kind_period_start_fkey";
                        columns: [
                            "period_kind",
                            "period_start"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_ranking_periods";
                        referencedColumns: [
                            "period_kind",
                            "period_start"
                        ];
                    },
                    {
                        foreignKeyName: "staff_ranking_groups_specialty_id_fkey";
                        columns: [
                            "specialty_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "specialties";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_ranking_periods": {
                Row: {
                    "computed_at": string;
                    "computed_by": string | null;
                    "config": NonNullable<Json>;
                    "period_kind": string;
                    "period_start": string;
                };
                ComputedFields: never;
                Insert: {
                    "computed_at"?: string;
                    "computed_by"?: string | null;
                    "config"?: NonNullable<Json>;
                    "period_kind": string;
                    "period_start": string;
                };
                Update: {
                    "computed_at"?: string;
                    "computed_by"?: string | null;
                    "config"?: NonNullable<Json>;
                    "period_kind"?: string;
                    "period_start"?: string;
                };
                Relationships: [
                ];
            };
            "staff_rankings": {
                Row: {
                    "biz_id": string;
                    "city": string;
                    "clients_count": number;
                    "created_at": string;
                    "id": string;
                    "notified_at": string | null;
                    "period_kind": string;
                    "period_start": string;
                    "place": number;
                    "returning_count": number;
                    "returning_share": number | null;
                    "reviews_count": number;
                    "score": number;
                    "specialty_id": string;
                    "staff_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "city": string;
                    "clients_count"?: number;
                    "created_at"?: string;
                    "id"?: string;
                    "notified_at"?: string | null;
                    "period_kind": string;
                    "period_start": string;
                    "place": number;
                    "returning_count"?: number;
                    "returning_share"?: number | null;
                    "reviews_count": number;
                    "score": number;
                    "specialty_id": string;
                    "staff_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "city"?: string;
                    "clients_count"?: number;
                    "created_at"?: string;
                    "id"?: string;
                    "notified_at"?: string | null;
                    "period_kind"?: string;
                    "period_start"?: string;
                    "place"?: number;
                    "returning_count"?: number;
                    "returning_share"?: number | null;
                    "reviews_count"?: number;
                    "score"?: number;
                    "specialty_id"?: string;
                    "staff_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_rankings_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_rankings_period_kind_period_start_fkey";
                        columns: [
                            "period_kind",
                            "period_start"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_ranking_periods";
                        referencedColumns: [
                            "period_kind",
                            "period_start"
                        ];
                    },
                    {
                        foreignKeyName: "staff_rankings_specialty_id_fkey";
                        columns: [
                            "specialty_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "specialties";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_rankings_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_schedule_versions": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "created_by": string;
                    "cycle_length": number | null;
                    "days": NonNullable<Json>;
                    "effective_from": string;
                    "id": string;
                    "kind": string;
                    "revision": number;
                    "staff_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string;
                    "created_by": string;
                    "cycle_length"?: number | null;
                    "days": NonNullable<Json>;
                    "effective_from": string;
                    "id"?: string;
                    "kind": string;
                    "revision": number;
                    "staff_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string;
                    "cycle_length"?: number | null;
                    "days"?: NonNullable<Json>;
                    "effective_from"?: string;
                    "id"?: string;
                    "kind"?: string;
                    "revision"?: number;
                    "staff_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_schedule_versions_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_schedule_versions_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_schedule_versions_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_shift_aggregates": {
                Row: {
                    "biz_id": string;
                    "id": string;
                    "period_type": string;
                    "period_value": string;
                    "shifts_count": number;
                    "staff_id": string;
                    "total_amount": number;
                    "total_late_minutes": number;
                    "total_master": number;
                    "total_salon": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "id"?: string;
                    "period_type": string;
                    "period_value": string;
                    "shifts_count"?: number;
                    "staff_id": string;
                    "total_amount"?: number;
                    "total_late_minutes"?: number;
                    "total_master"?: number;
                    "total_salon"?: number;
                    "updated_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "id"?: string;
                    "period_type"?: string;
                    "period_value"?: string;
                    "shifts_count"?: number;
                    "staff_id"?: string;
                    "total_amount"?: number;
                    "total_late_minutes"?: number;
                    "total_master"?: number;
                    "total_salon"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_shift_aggregates_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_shift_aggregates_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_shift_close_attempts": {
                Row: {
                    "attempted_at": string;
                    "claim_token": string;
                    "lease_until": string;
                    "shift_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempted_at": string;
                    "claim_token": string;
                    "lease_until": string;
                    "shift_id": string;
                };
                Update: {
                    "attempted_at"?: string;
                    "claim_token"?: string;
                    "lease_until"?: string;
                    "shift_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_shift_close_attempts_shift_id_fkey";
                        columns: [
                            "shift_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "staff_shifts";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_shift_expenses": {
                Row: {
                    "amount": number;
                    "created_at": string;
                    "id": string;
                    "shift_id": string;
                    "title": string;
                };
                ComputedFields: never;
                Insert: {
                    "amount"?: number;
                    "created_at"?: string;
                    "id"?: string;
                    "shift_id": string;
                    "title": string;
                };
                Update: {
                    "amount"?: number;
                    "created_at"?: string;
                    "id"?: string;
                    "shift_id"?: string;
                    "title"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_shift_expenses_shift_id_fkey";
                        columns: [
                            "shift_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_shifts";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_shift_items": {
                Row: {
                    "benefit_base": number | null;
                    "benefit_price": number | null;
                    "booking_id": string | null;
                    "certificate_amount": number;
                    "certificate_id": string | null;
                    "client_name": string | null;
                    "consumables_amount": number;
                    "created_at": string;
                    "discount_amount": number;
                    "id": string;
                    "note": string | null;
                    "package_amount": number;
                    "package_requested_id": string | null;
                    "payment_method": string;
                    "service_amount": number;
                    "service_name": string | null;
                    "shift_id": string;
                    "tip_amount": number;
                };
                ComputedFields: never;
                Insert: {
                    "benefit_base"?: number | null;
                    "benefit_price"?: number | null;
                    "booking_id"?: string | null;
                    "certificate_amount"?: number;
                    "certificate_id"?: string | null;
                    "client_name"?: string | null;
                    "consumables_amount"?: number;
                    "created_at"?: string;
                    "discount_amount"?: number;
                    "id"?: string;
                    "note"?: string | null;
                    "package_amount"?: number;
                    "package_requested_id"?: string | null;
                    "payment_method"?: string;
                    "service_amount"?: number;
                    "service_name"?: string | null;
                    "shift_id": string;
                    "tip_amount"?: number;
                };
                Update: {
                    "benefit_base"?: number | null;
                    "benefit_price"?: number | null;
                    "booking_id"?: string | null;
                    "certificate_amount"?: number;
                    "certificate_id"?: string | null;
                    "client_name"?: string | null;
                    "consumables_amount"?: number;
                    "created_at"?: string;
                    "discount_amount"?: number;
                    "id"?: string;
                    "note"?: string | null;
                    "package_amount"?: number;
                    "package_requested_id"?: string | null;
                    "payment_method"?: string;
                    "service_amount"?: number;
                    "service_name"?: string | null;
                    "shift_id"?: string;
                    "tip_amount"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_shift_items_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_shift_items_certificate_id_fkey";
                        columns: [
                            "certificate_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "gift_certificates";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_shift_items_shift_id_fkey";
                        columns: [
                            "shift_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_shifts";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_shifts": {
                Row: {
                    "auto_closed": boolean;
                    "biz_id": string;
                    "branch_id": string;
                    "closed_at": string | null;
                    "consumables_amount": number;
                    "created_at": string;
                    "discount_amount": number;
                    "expected_start": string | null;
                    "guaranteed_amount": number;
                    "hourly_rate": number | null;
                    "hours_worked": number | null;
                    "id": string;
                    "late_minutes": number;
                    "ledger_revision": number;
                    "master_share": number;
                    "opened_at": string | null;
                    "percent_master": number;
                    "percent_salon": number;
                    "reopen_close_cap": string | null;
                    "reopened_at": string | null;
                    "salon_share": number;
                    "shift_date": string;
                    "staff_id": string;
                    "status": string;
                    "terms_frozen_at": string | null;
                    "tips_amount": number;
                    "topup_amount": number;
                    "total_amount": number;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "auto_closed"?: boolean;
                    "biz_id": string;
                    "branch_id": string;
                    "closed_at"?: string | null;
                    "consumables_amount"?: number;
                    "created_at"?: string;
                    "discount_amount"?: number;
                    "expected_start"?: string | null;
                    "guaranteed_amount"?: number;
                    "hourly_rate"?: number | null;
                    "hours_worked"?: number | null;
                    "id"?: string;
                    "late_minutes"?: number;
                    "ledger_revision"?: number;
                    "master_share"?: number;
                    "opened_at"?: string | null;
                    "percent_master"?: number;
                    "percent_salon"?: number;
                    "reopen_close_cap"?: string | null;
                    "reopened_at"?: string | null;
                    "salon_share"?: number;
                    "shift_date": string;
                    "staff_id": string;
                    "status"?: string;
                    "terms_frozen_at"?: string | null;
                    "tips_amount"?: number;
                    "topup_amount"?: number;
                    "total_amount"?: number;
                    "updated_at"?: string;
                };
                Update: {
                    "auto_closed"?: boolean;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "closed_at"?: string | null;
                    "consumables_amount"?: number;
                    "created_at"?: string;
                    "discount_amount"?: number;
                    "expected_start"?: string | null;
                    "guaranteed_amount"?: number;
                    "hourly_rate"?: number | null;
                    "hours_worked"?: number | null;
                    "id"?: string;
                    "late_minutes"?: number;
                    "ledger_revision"?: number;
                    "master_share"?: number;
                    "opened_at"?: string | null;
                    "percent_master"?: number;
                    "percent_salon"?: number;
                    "reopen_close_cap"?: string | null;
                    "reopened_at"?: string | null;
                    "salon_share"?: number;
                    "shift_date"?: string;
                    "staff_id"?: string;
                    "status"?: string;
                    "terms_frozen_at"?: string | null;
                    "tips_amount"?: number;
                    "topup_amount"?: number;
                    "total_amount"?: number;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_shifts_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_shifts_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_shifts_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_time_off": {
                Row: {
                    "biz_id": string;
                    "cancelled_at": string | null;
                    "cancelled_by": string | null;
                    "created_at": string | null;
                    "created_by": string | null;
                    "date_from": string;
                    "date_to": string;
                    "ended_early_from": string | null;
                    "id": string;
                    "kind": string;
                    "open_bookings_accepted": boolean;
                    "reason": string | null;
                    "staff_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "created_at"?: string | null;
                    "created_by"?: string | null;
                    "date_from": string;
                    "date_to": string;
                    "ended_early_from"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "open_bookings_accepted"?: boolean;
                    "reason"?: string | null;
                    "staff_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "cancelled_at"?: string | null;
                    "cancelled_by"?: string | null;
                    "created_at"?: string | null;
                    "created_by"?: string | null;
                    "date_from"?: string;
                    "date_to"?: string;
                    "ended_early_from"?: string | null;
                    "id"?: string;
                    "kind"?: string;
                    "open_bookings_accepted"?: boolean;
                    "reason"?: string | null;
                    "staff_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_time_off_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_time_off_ended_early_from_fkey";
                        columns: [
                            "ended_early_from"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_time_off";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_time_off_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "staff_time_off_requests": {
                Row: {
                    "biz_id": string;
                    "comment": string | null;
                    "created_at": string;
                    "created_by": string;
                    "date_from": string;
                    "date_to": string;
                    "decided_at": string | null;
                    "decided_by": string | null;
                    "decision_note": string | null;
                    "id": string;
                    "staff_id": string;
                    "status": string;
                    "time_off_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "comment"?: string | null;
                    "created_at"?: string;
                    "created_by": string;
                    "date_from": string;
                    "date_to": string;
                    "decided_at"?: string | null;
                    "decided_by"?: string | null;
                    "decision_note"?: string | null;
                    "id"?: string;
                    "staff_id": string;
                    "status"?: string;
                    "time_off_id"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "comment"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string;
                    "date_from"?: string;
                    "date_to"?: string;
                    "decided_at"?: string | null;
                    "decided_by"?: string | null;
                    "decision_note"?: string | null;
                    "id"?: string;
                    "staff_id"?: string;
                    "status"?: string;
                    "time_off_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "staff_time_off_requests_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_time_off_requests_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "staff_time_off_requests_time_off_id_fkey";
                        columns: [
                            "time_off_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff_time_off";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "super_admins_legacy": {
                Row: {
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "user_id": string;
                };
                Update: {
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "super_admins_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "supply_item_requesters": {
                Row: {
                    "created_at": string;
                    "item_id": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "item_id": string;
                    "user_id": string;
                };
                Update: {
                    "created_at"?: string;
                    "item_id"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "supply_item_requesters_item_id_fkey";
                        columns: [
                            "item_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "supply_items";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "supply_items": {
                Row: {
                    "added_while_shopping": boolean;
                    "biz_id": string;
                    "branch_id": string;
                    "carried_from": string | null;
                    "created_at": string;
                    "created_by": string;
                    "created_by_kind": string;
                    "created_by_staff": string | null;
                    "id": string;
                    "marked_at": string | null;
                    "marked_by": string | null;
                    "name": string;
                    "name_key": string;
                    "note": string | null;
                    "qty": string | null;
                    "round_id": string;
                    "status": string;
                    "updated_at": string;
                    "urgency": string;
                };
                ComputedFields: never;
                Insert: {
                    "added_while_shopping"?: boolean;
                    "biz_id": string;
                    "branch_id": string;
                    "carried_from"?: string | null;
                    "created_at"?: string;
                    "created_by": string;
                    "created_by_kind": string;
                    "created_by_staff"?: string | null;
                    "id"?: string;
                    "marked_at"?: string | null;
                    "marked_by"?: string | null;
                    "name": string;
                    "name_key": string;
                    "note"?: string | null;
                    "qty"?: string | null;
                    "round_id": string;
                    "status"?: string;
                    "updated_at"?: string;
                    "urgency"?: string;
                };
                Update: {
                    "added_while_shopping"?: boolean;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "carried_from"?: string | null;
                    "created_at"?: string;
                    "created_by"?: string;
                    "created_by_kind"?: string;
                    "created_by_staff"?: string | null;
                    "id"?: string;
                    "marked_at"?: string | null;
                    "marked_by"?: string | null;
                    "name"?: string;
                    "name_key"?: string;
                    "note"?: string | null;
                    "qty"?: string | null;
                    "round_id"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                    "urgency"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "supply_items_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_items_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_items_carried_from_fkey";
                        columns: [
                            "carried_from"
                        ];
                        isOneToOne: false;
                        referencedRelation: "supply_items";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_items_created_by_staff_fkey";
                        columns: [
                            "created_by_staff"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_items_round_id_fkey";
                        columns: [
                            "round_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "supply_rounds";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "supply_log": {
                Row: {
                    "action": string;
                    "actor": string | null;
                    "biz_id": string;
                    "branch_id": string | null;
                    "client_op_id": string | null;
                    "created_at": string;
                    "id": number;
                    "item_id": string | null;
                    "payload": NonNullable<Json>;
                    "round_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor"?: string | null;
                    "biz_id": string;
                    "branch_id"?: string | null;
                    "client_op_id"?: string | null;
                    "created_at"?: string;
                    "id"?: never;
                    "item_id"?: string | null;
                    "payload"?: NonNullable<Json>;
                    "round_id"?: string | null;
                };
                Update: {
                    "action"?: string;
                    "actor"?: string | null;
                    "biz_id"?: string;
                    "branch_id"?: string | null;
                    "client_op_id"?: string | null;
                    "created_at"?: string;
                    "id"?: never;
                    "item_id"?: string | null;
                    "payload"?: NonNullable<Json>;
                    "round_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "supply_log_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_log_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_log_item_id_fkey";
                        columns: [
                            "item_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "supply_items";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_log_round_id_fkey";
                        columns: [
                            "round_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "supply_rounds";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "supply_notification_outbox": {
                Row: {
                    "attempts": number;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "dedupe_key": string;
                    "event": string;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "payload": NonNullable<Json>;
                    "recipient_user_ids": (string)[];
                    "round_id": string | null;
                    "sent_at": string | null;
                    "sent_user_ids": (string)[];
                    "status": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string;
                    "dedupe_key": string;
                    "event": string;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "payload"?: NonNullable<Json>;
                    "recipient_user_ids"?: (string)[];
                    "round_id"?: string | null;
                    "sent_at"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "status"?: string;
                    "updated_at"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "dedupe_key"?: string;
                    "event"?: string;
                    "id"?: string;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "payload"?: NonNullable<Json>;
                    "recipient_user_ids"?: (string)[];
                    "round_id"?: string | null;
                    "sent_at"?: string | null;
                    "sent_user_ids"?: (string)[];
                    "status"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "supply_notification_outbox_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_notification_outbox_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_notification_outbox_round_id_fkey";
                        columns: [
                            "round_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "supply_rounds";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "supply_rounds": {
                Row: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "created_by": string | null;
                    "finished_at": string | null;
                    "finished_by": string | null;
                    "id": string;
                    "note": string | null;
                    "planned_date": string | null;
                    "started_at": string | null;
                    "started_by": string | null;
                    "status": string;
                    "total_amount": number | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_id": string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "finished_at"?: string | null;
                    "finished_by"?: string | null;
                    "id"?: string;
                    "note"?: string | null;
                    "planned_date"?: string | null;
                    "started_at"?: string | null;
                    "started_by"?: string | null;
                    "status"?: string;
                    "total_amount"?: number | null;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_id"?: string;
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "finished_at"?: string | null;
                    "finished_by"?: string | null;
                    "id"?: string;
                    "note"?: string | null;
                    "planned_date"?: string | null;
                    "started_at"?: string | null;
                    "started_by"?: string | null;
                    "status"?: string;
                    "total_amount"?: number | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "supply_rounds_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "supply_rounds_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "supply_settings": {
                Row: {
                    "biz_id": string;
                    "notify_out": boolean;
                    "notify_reminders": boolean;
                    "staff_can_add": boolean;
                    "updated_at": string;
                    "updated_by": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "notify_out"?: boolean;
                    "notify_reminders"?: boolean;
                    "staff_can_add"?: boolean;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                };
                Update: {
                    "biz_id"?: string;
                    "notify_out"?: boolean;
                    "notify_reminders"?: boolean;
                    "staff_can_add"?: boolean;
                    "updated_at"?: string;
                    "updated_by"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "supply_settings_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "telegram_auth_audit_log": {
                Row: {
                    "created_at": string;
                    "decision": string | null;
                    "event_type": string;
                    "id": string;
                    "linkage": string | null;
                    "metadata": NonNullable<Json>;
                    "nonce": string | null;
                    "reason": string | null;
                    "status": string | null;
                    "telegram_id": number | null;
                    "user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "decision"?: string | null;
                    "event_type": string;
                    "id"?: string;
                    "linkage"?: string | null;
                    "metadata"?: NonNullable<Json>;
                    "nonce"?: string | null;
                    "reason"?: string | null;
                    "status"?: string | null;
                    "telegram_id"?: number | null;
                    "user_id"?: string | null;
                };
                Update: {
                    "created_at"?: string;
                    "decision"?: string | null;
                    "event_type"?: string;
                    "id"?: string;
                    "linkage"?: string | null;
                    "metadata"?: NonNullable<Json>;
                    "nonce"?: string | null;
                    "reason"?: string | null;
                    "status"?: string | null;
                    "telegram_id"?: number | null;
                    "user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "telegram_auth_audit_log_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "telegram_mobile_auth_attempts": {
                Row: {
                    "code_challenge": string | null;
                    "consumed_at": string | null;
                    "created_at": string;
                    "exchange_code": string | null;
                    "expires_at": string;
                    "id": string;
                    "linkage": string | null;
                    "nonce": string;
                    "source": Json | null;
                    "status": string;
                    "telegram_context": Json | null;
                    "telegram_id": number | null;
                    "user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "code_challenge"?: string | null;
                    "consumed_at"?: string | null;
                    "created_at"?: string;
                    "exchange_code"?: string | null;
                    "expires_at": string;
                    "id"?: string;
                    "linkage"?: string | null;
                    "nonce": string;
                    "source"?: Json | null;
                    "status": string;
                    "telegram_context"?: Json | null;
                    "telegram_id"?: number | null;
                    "user_id"?: string | null;
                };
                Update: {
                    "code_challenge"?: string | null;
                    "consumed_at"?: string | null;
                    "created_at"?: string;
                    "exchange_code"?: string | null;
                    "expires_at"?: string;
                    "id"?: string;
                    "linkage"?: string | null;
                    "nonce"?: string;
                    "source"?: Json | null;
                    "status"?: string;
                    "telegram_context"?: Json | null;
                    "telegram_id"?: number | null;
                    "user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "telegram_mobile_auth_attempts_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "telegram_profile_link_attempts": {
                Row: {
                    "created_at": string;
                    "expires_at": string;
                    "owner_id": string;
                    "status": string;
                    "telegram_id": number | null;
                    "telegram_name": string | null;
                    "telegram_username": string | null;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "expires_at"?: string;
                    "owner_id": string;
                    "status"?: string;
                    "telegram_id"?: number | null;
                    "telegram_name"?: string | null;
                    "telegram_username"?: string | null;
                    "token_hash": string;
                };
                Update: {
                    "created_at"?: string;
                    "expires_at"?: string;
                    "owner_id"?: string;
                    "status"?: string;
                    "telegram_id"?: number | null;
                    "telegram_name"?: string | null;
                    "telegram_username"?: string | null;
                    "token_hash"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "telegram_profile_link_attempts_owner_id_fkey";
                        columns: [
                            "owner_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "telegram_web_login_attempts": {
                Row: {
                    "browser_hash": string;
                    "created_at": string;
                    "expires_at": string;
                    "status": string;
                    "telegram_id": number | null;
                    "telegram_name": string | null;
                    "token_hash": string;
                };
                ComputedFields: never;
                Insert: {
                    "browser_hash": string;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "status"?: string;
                    "telegram_id"?: number | null;
                    "telegram_name"?: string | null;
                    "token_hash": string;
                };
                Update: {
                    "browser_hash"?: string;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "status"?: string;
                    "telegram_id"?: number | null;
                    "telegram_name"?: string | null;
                    "token_hash"?: string;
                };
                Relationships: [
                ];
            };
            "user_current_business": {
                Row: {
                    "biz_id": string;
                    "updated_at": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "updated_at"?: string;
                    "user_id": string;
                };
                Update: {
                    "biz_id"?: string;
                    "updated_at"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "user_current_business_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_current_business_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "user_global_roles": {
                Row: {
                    "created_at": string | null;
                    "role_id": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string | null;
                    "role_id": string;
                    "user_id": string;
                };
                Update: {
                    "created_at"?: string | null;
                    "role_id"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "user_global_roles_role_id_fkey";
                        columns: [
                            "role_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "roles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_global_roles_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "user_lifecycle_commands": {
                Row: {
                    "action": string;
                    "actor_id": string;
                    "command_id": string;
                    "completed": boolean;
                    "completed_at": string | null;
                    "created_at": string;
                    "reason": string | null;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "action": string;
                    "actor_id": string;
                    "command_id"?: string;
                    "completed"?: boolean;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "reason"?: string | null;
                    "user_id": string;
                };
                Update: {
                    "action"?: string;
                    "actor_id"?: string;
                    "command_id"?: string;
                    "completed"?: boolean;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "reason"?: string | null;
                    "user_id"?: string;
                };
                Relationships: [
                ];
            };
            "user_notification_email_sources": {
                Row: {
                    "created_at": string;
                    "email_id": string;
                    "provider_subject": string | null;
                    "source": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "email_id": string;
                    "provider_subject"?: string | null;
                    "source": string;
                };
                Update: {
                    "created_at"?: string;
                    "email_id"?: string;
                    "provider_subject"?: string | null;
                    "source"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "user_notification_email_sources_email_id_fkey";
                        columns: [
                            "email_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "user_notification_emails";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "user_notification_emails": {
                Row: {
                    "created_at": string;
                    "email": string;
                    "enabled": boolean;
                    "id": string;
                    "updated_at": string;
                    "user_id": string;
                    "verified": boolean;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "email": string;
                    "enabled"?: boolean;
                    "id"?: string;
                    "updated_at"?: string;
                    "user_id": string;
                    "verified"?: boolean;
                };
                Update: {
                    "created_at"?: string;
                    "email"?: string;
                    "enabled"?: boolean;
                    "id"?: string;
                    "updated_at"?: string;
                    "user_id"?: string;
                    "verified"?: boolean;
                };
                Relationships: [
                    {
                        foreignKeyName: "user_notification_emails_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "user_roles": {
                Row: {
                    "biz_id": string | null;
                    "biz_key": string | null;
                    "id": string;
                    "role_id": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id"?: string | null;
                    "biz_key"?: never;
                    "id"?: string;
                    "role_id": string;
                    "user_id": string;
                };
                Update: {
                    "biz_id"?: string | null;
                    "biz_key"?: never;
                    "id"?: string;
                    "role_id"?: string;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "user_roles_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_roles_role_fk";
                        columns: [
                            "role_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "roles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_roles_role_id_fkey";
                        columns: [
                            "role_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "roles";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_roles_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "user_suspensions": {
                Row: {
                    "created_at": string;
                    "created_by": string | null;
                    "reason": string | null;
                    "user_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "reason"?: string | null;
                    "user_id": string;
                };
                Update: {
                    "created_at"?: string;
                    "created_by"?: string | null;
                    "reason"?: string | null;
                    "user_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "user_suspensions_created_by_fkey";
                        columns: [
                            "created_by"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_suspensions_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "visit_package_plans": {
                Row: {
                    "biz_id": string;
                    "branch_ids": (string)[] | null;
                    "created_at": string;
                    "discount_type": Database["public"]['Enums']["visit_package_discount_type"];
                    "discount_value": number;
                    "id": string;
                    "is_active": boolean;
                    "name_en": string | null;
                    "name_ky": string | null;
                    "name_ru": string;
                    "price": number | null;
                    "service_id": string | null;
                    "updated_at": string;
                    "validity_days": number;
                    "visit_count": number;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "branch_ids"?: (string)[] | null;
                    "created_at"?: string;
                    "discount_type": Database["public"]['Enums']["visit_package_discount_type"];
                    "discount_value": number;
                    "id"?: string;
                    "is_active"?: boolean;
                    "name_en"?: string | null;
                    "name_ky"?: string | null;
                    "name_ru": string;
                    "price"?: number | null;
                    "service_id"?: string | null;
                    "updated_at"?: string;
                    "validity_days": number;
                    "visit_count": number;
                };
                Update: {
                    "biz_id"?: string;
                    "branch_ids"?: (string)[] | null;
                    "created_at"?: string;
                    "discount_type"?: Database["public"]['Enums']["visit_package_discount_type"];
                    "discount_value"?: number;
                    "id"?: string;
                    "is_active"?: boolean;
                    "name_en"?: string | null;
                    "name_ky"?: string | null;
                    "name_ru"?: string;
                    "price"?: number | null;
                    "service_id"?: string | null;
                    "updated_at"?: string;
                    "validity_days"?: number;
                    "visit_count"?: number;
                };
                Relationships: [
                    {
                        foreignKeyName: "visit_package_plans_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "visit_package_plans_service_id_fkey";
                        columns: [
                            "service_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "services";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "walk_in_queue_entries": {
                Row: {
                    "biz_id": string;
                    "booking_id": string;
                    "branch_id": string;
                    "call_count": number;
                    "called_at": string | null;
                    "claim_hash": string | null;
                    "claim_until": string | null;
                    "client_here_at": string | null;
                    "client_id": string | null;
                    "client_phone_e164": string | null;
                    "close_reason": string | null;
                    "closed_at": string | null;
                    "created_by": string;
                    "desk_device_id": string | null;
                    "duration_min": number | null;
                    "fits_today": boolean;
                    "id": string;
                    "joined_at": string;
                    "origin": string;
                    "queue_day": string;
                    "ready_since": string | null;
                    "request_hash": string | null;
                    "request_id": string;
                    "serving_at": string | null;
                    "staff_id": string;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_id": string;
                    "branch_id": string;
                    "call_count"?: number;
                    "called_at"?: string | null;
                    "claim_hash"?: string | null;
                    "claim_until"?: string | null;
                    "client_here_at"?: string | null;
                    "client_id"?: string | null;
                    "client_phone_e164"?: string | null;
                    "close_reason"?: string | null;
                    "closed_at"?: string | null;
                    "created_by": string;
                    "desk_device_id"?: string | null;
                    "duration_min"?: number | null;
                    "fits_today"?: boolean;
                    "id"?: string;
                    "joined_at"?: string;
                    "origin": string;
                    "queue_day": string;
                    "ready_since"?: string | null;
                    "request_hash"?: string | null;
                    "request_id": string;
                    "serving_at"?: string | null;
                    "staff_id": string;
                    "status"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_id"?: string;
                    "branch_id"?: string;
                    "call_count"?: number;
                    "called_at"?: string | null;
                    "claim_hash"?: string | null;
                    "claim_until"?: string | null;
                    "client_here_at"?: string | null;
                    "client_id"?: string | null;
                    "client_phone_e164"?: string | null;
                    "close_reason"?: string | null;
                    "closed_at"?: string | null;
                    "created_by"?: string;
                    "desk_device_id"?: string | null;
                    "duration_min"?: number | null;
                    "fits_today"?: boolean;
                    "id"?: string;
                    "joined_at"?: string;
                    "origin"?: string;
                    "queue_day"?: string;
                    "ready_since"?: string | null;
                    "request_hash"?: string | null;
                    "request_id"?: string;
                    "serving_at"?: string | null;
                    "staff_id"?: string;
                    "status"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "walk_in_queue_entries_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "walk_in_queue_entries_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: true;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "walk_in_queue_entries_branch_id_fkey";
                        columns: [
                            "branch_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "branches";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "walk_in_queue_entries_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "walk_in_queue_entries_desk_device_id_fkey";
                        columns: [
                            "desk_device_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "desk_devices";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "walk_in_queue_entries_staff_id_fkey";
                        columns: [
                            "staff_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "staff";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "weekly_digests": {
                Row: {
                    "advice": string | null;
                    "advice_error": string | null;
                    "advice_model": string | null;
                    "advice_reserved_at": string | null;
                    "advice_settled_at": string | null;
                    "advice_status": string;
                    "attempts": number;
                    "biz_id": string;
                    "cache_read_tokens": number;
                    "cache_write_tokens": number;
                    "channels": (string)[];
                    "cost_micro_usd": number;
                    "created_at": string;
                    "data": Json | null;
                    "id": string;
                    "input_tokens": number;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "output_tokens": number;
                    "sent_at": string | null;
                    "status": string;
                    "unsubscribe_token": string | null;
                    "unsubscribe_token_hash": string | null;
                    "updated_at": string;
                    "week_start": string;
                };
                ComputedFields: never;
                Insert: {
                    "advice"?: string | null;
                    "advice_error"?: string | null;
                    "advice_model"?: string | null;
                    "advice_reserved_at"?: string | null;
                    "advice_settled_at"?: string | null;
                    "advice_status"?: string;
                    "attempts"?: number;
                    "biz_id": string;
                    "cache_read_tokens"?: number;
                    "cache_write_tokens"?: number;
                    "channels"?: (string)[];
                    "cost_micro_usd"?: number;
                    "created_at"?: string;
                    "data"?: Json | null;
                    "id"?: string;
                    "input_tokens"?: number;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "output_tokens"?: number;
                    "sent_at"?: string | null;
                    "status"?: string;
                    "unsubscribe_token"?: string | null;
                    "unsubscribe_token_hash"?: string | null;
                    "updated_at"?: string;
                    "week_start": string;
                };
                Update: {
                    "advice"?: string | null;
                    "advice_error"?: string | null;
                    "advice_model"?: string | null;
                    "advice_reserved_at"?: string | null;
                    "advice_settled_at"?: string | null;
                    "advice_status"?: string;
                    "attempts"?: number;
                    "biz_id"?: string;
                    "cache_read_tokens"?: number;
                    "cache_write_tokens"?: number;
                    "channels"?: (string)[];
                    "cost_micro_usd"?: number;
                    "created_at"?: string;
                    "data"?: Json | null;
                    "id"?: string;
                    "input_tokens"?: number;
                    "last_error"?: string | null;
                    "lease_expires_at"?: string | null;
                    "lease_token"?: string | null;
                    "next_attempt_at"?: string;
                    "output_tokens"?: number;
                    "sent_at"?: string | null;
                    "status"?: string;
                    "unsubscribe_token"?: string | null;
                    "unsubscribe_token_hash"?: string | null;
                    "updated_at"?: string;
                    "week_start"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "weekly_digests_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "whatsapp_assistant_contacts": {
                Row: {
                    "biz_id": string | null;
                    "choice_count": number;
                    "choice_window_at": string | null;
                    "choosing_until": string | null;
                    "created_at": string;
                    "last_inbound_at": string;
                    "locale": string;
                    "opted_out_at": string | null;
                    "phone_hash": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id"?: string | null;
                    "choice_count"?: number;
                    "choice_window_at"?: string | null;
                    "choosing_until"?: string | null;
                    "created_at"?: string;
                    "last_inbound_at"?: string;
                    "locale"?: string;
                    "opted_out_at"?: string | null;
                    "phone_hash": string;
                    "updated_at"?: string;
                };
                Update: {
                    "biz_id"?: string | null;
                    "choice_count"?: number;
                    "choice_window_at"?: string | null;
                    "choosing_until"?: string | null;
                    "created_at"?: string;
                    "last_inbound_at"?: string;
                    "locale"?: string;
                    "opted_out_at"?: string | null;
                    "phone_hash"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "whatsapp_assistant_contacts_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "whatsapp_assistant_conversations": {
                Row: {
                    "biz_id": string;
                    "messages": NonNullable<Json>;
                    "phone_hash": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "messages"?: NonNullable<Json>;
                    "phone_hash": string;
                    "updated_at"?: string;
                };
                Update: {
                    "biz_id"?: string;
                    "messages"?: NonNullable<Json>;
                    "phone_hash"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "whatsapp_assistant_conversations_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "whatsapp_assistant_drafts": {
                Row: {
                    "biz_id": string;
                    "booking_id": string | null;
                    "channel": string;
                    "claimed_at": string | null;
                    "client_id": string | null;
                    "contact": Json | null;
                    "contact_message_id": string | null;
                    "contact_requested_at": string | null;
                    "created_at": string;
                    "expires_at": string;
                    "finished_at": string | null;
                    "id": string;
                    "payload": NonNullable<Json>;
                    "phone_hash": string;
                    "status": string;
                    "summary": NonNullable<Json>;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id": string;
                    "booking_id"?: string | null;
                    "channel"?: string;
                    "claimed_at"?: string | null;
                    "client_id"?: string | null;
                    "contact"?: Json | null;
                    "contact_message_id"?: string | null;
                    "contact_requested_at"?: string | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "finished_at"?: string | null;
                    "id"?: string;
                    "payload": NonNullable<Json>;
                    "phone_hash": string;
                    "status"?: string;
                    "summary": NonNullable<Json>;
                };
                Update: {
                    "biz_id"?: string;
                    "booking_id"?: string | null;
                    "channel"?: string;
                    "claimed_at"?: string | null;
                    "client_id"?: string | null;
                    "contact"?: Json | null;
                    "contact_message_id"?: string | null;
                    "contact_requested_at"?: string | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "finished_at"?: string | null;
                    "id"?: string;
                    "payload"?: NonNullable<Json>;
                    "phone_hash"?: string;
                    "status"?: string;
                    "summary"?: NonNullable<Json>;
                };
                Relationships: [
                    {
                        foreignKeyName: "whatsapp_assistant_drafts_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "whatsapp_assistant_drafts_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "whatsapp_assistant_drafts_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "whatsapp_assistant_inbox": {
                Row: {
                    "attempts": number;
                    "available_at": string;
                    "button_id": string | null;
                    "channel": string;
                    "completed_at": string | null;
                    "created_at": string;
                    "id": string;
                    "kind": string;
                    "lease_token": string | null;
                    "lease_until": string | null;
                    "message_id": string;
                    "message_text": string | null;
                    "outcome": string | null;
                    "phone_hash": string;
                    "profile_name": string | null;
                    "provider_seq": number | null;
                    "provider_timestamp": string;
                    "replies": Json | null;
                    "reply_started_at": string | null;
                    "route": string;
                    "sender": string | null;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "available_at"?: string;
                    "button_id"?: string | null;
                    "channel"?: string;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "kind": string;
                    "lease_token"?: string | null;
                    "lease_until"?: string | null;
                    "message_id": string;
                    "message_text"?: string | null;
                    "outcome"?: string | null;
                    "phone_hash": string;
                    "profile_name"?: string | null;
                    "provider_seq"?: number | null;
                    "provider_timestamp": string;
                    "replies"?: Json | null;
                    "reply_started_at"?: string | null;
                    "route"?: string;
                    "sender"?: string | null;
                    "status"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "available_at"?: string;
                    "button_id"?: string | null;
                    "channel"?: string;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "kind"?: string;
                    "lease_token"?: string | null;
                    "lease_until"?: string | null;
                    "message_id"?: string;
                    "message_text"?: string | null;
                    "outcome"?: string | null;
                    "phone_hash"?: string;
                    "profile_name"?: string | null;
                    "provider_seq"?: number | null;
                    "provider_timestamp"?: string;
                    "replies"?: Json | null;
                    "reply_started_at"?: string | null;
                    "route"?: string;
                    "sender"?: string | null;
                    "status"?: string;
                };
                Relationships: [
                ];
            };
            "whatsapp_code_sends": {
                Row: {
                    "created_at": string;
                    "error_code": string | null;
                    "id": string;
                    "message_hash": string | null;
                    "phone_tail": string;
                    "purpose": string;
                    "status": string;
                    "updated_at": string;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string;
                    "error_code"?: string | null;
                    "id"?: string;
                    "message_hash"?: string | null;
                    "phone_tail": string;
                    "purpose": string;
                    "status": string;
                    "updated_at"?: string;
                };
                Update: {
                    "created_at"?: string;
                    "error_code"?: string | null;
                    "id"?: string;
                    "message_hash"?: string | null;
                    "phone_tail"?: string;
                    "purpose"?: string;
                    "status"?: string;
                    "updated_at"?: string;
                };
                Relationships: [
                ];
            };
            "whatsapp_inbox": {
                Row: {
                    "attempts": number;
                    "available_at": string;
                    "booking_number": number | null;
                    "command": string | null;
                    "command_receipt": Json | null;
                    "completed_at": string | null;
                    "created_at": string;
                    "id": string;
                    "last_error_code": string | null;
                    "lease_token": string | null;
                    "lease_until": string | null;
                    "message_id": string;
                    "message_text": string | null;
                    "message_type": string | null;
                    "payload_hash": string;
                    "provider_reply_id": string | null;
                    "provider_timestamp": string;
                    "pruned_at": string | null;
                    "receiver": string;
                    "reply_payload": Json | null;
                    "reply_started_at": string | null;
                    "sender": string | null;
                    "status": string;
                };
                ComputedFields: never;
                Insert: {
                    "attempts"?: number;
                    "available_at"?: string;
                    "booking_number"?: number | null;
                    "command"?: string | null;
                    "command_receipt"?: Json | null;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "last_error_code"?: string | null;
                    "lease_token"?: string | null;
                    "lease_until"?: string | null;
                    "message_id": string;
                    "message_text"?: string | null;
                    "message_type"?: string | null;
                    "payload_hash": string;
                    "provider_reply_id"?: string | null;
                    "provider_timestamp": string;
                    "pruned_at"?: string | null;
                    "receiver": string;
                    "reply_payload"?: Json | null;
                    "reply_started_at"?: string | null;
                    "sender"?: string | null;
                    "status"?: string;
                };
                Update: {
                    "attempts"?: number;
                    "available_at"?: string;
                    "booking_number"?: number | null;
                    "command"?: string | null;
                    "command_receipt"?: Json | null;
                    "completed_at"?: string | null;
                    "created_at"?: string;
                    "id"?: string;
                    "last_error_code"?: string | null;
                    "lease_token"?: string | null;
                    "lease_until"?: string | null;
                    "message_id"?: string;
                    "message_text"?: string | null;
                    "message_type"?: string | null;
                    "payload_hash"?: string;
                    "provider_reply_id"?: string | null;
                    "provider_timestamp"?: string;
                    "pruned_at"?: string | null;
                    "receiver"?: string;
                    "reply_payload"?: Json | null;
                    "reply_started_at"?: string | null;
                    "sender"?: string | null;
                    "status"?: string;
                };
                Relationships: [
                ];
            };
            "whatsapp_messages": {
                Row: {
                    "biz_id": string | null;
                    "booking_id": string | null;
                    "client_id": string | null;
                    "created_at": string;
                    "from_phone": string;
                    "id": string;
                    "message_text": string | null;
                    "message_timestamp": string;
                    "message_type": string;
                    "processed": boolean | null;
                    "processed_at": string | null;
                    "raw_data": Json | null;
                    "to_phone": string | null;
                    "updated_at": string;
                    "whatsapp_message_id": string;
                };
                ComputedFields: never;
                Insert: {
                    "biz_id"?: string | null;
                    "booking_id"?: string | null;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "from_phone": string;
                    "id"?: string;
                    "message_text"?: string | null;
                    "message_timestamp": string;
                    "message_type": string;
                    "processed"?: boolean | null;
                    "processed_at"?: string | null;
                    "raw_data"?: Json | null;
                    "to_phone"?: string | null;
                    "updated_at"?: string;
                    "whatsapp_message_id": string;
                };
                Update: {
                    "biz_id"?: string | null;
                    "booking_id"?: string | null;
                    "client_id"?: string | null;
                    "created_at"?: string;
                    "from_phone"?: string;
                    "id"?: string;
                    "message_text"?: string | null;
                    "message_timestamp"?: string;
                    "message_type"?: string;
                    "processed"?: boolean | null;
                    "processed_at"?: string | null;
                    "raw_data"?: Json | null;
                    "to_phone"?: string | null;
                    "updated_at"?: string;
                    "whatsapp_message_id"?: string;
                };
                Relationships: [
                    {
                        foreignKeyName: "whatsapp_messages_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "whatsapp_messages_booking_id_fkey";
                        columns: [
                            "booking_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "bookings";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "whatsapp_messages_client_id_fkey";
                        columns: [
                            "client_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "whatsapp_otp_codes": {
                Row: {
                    "code": string | null;
                    "code_challenge": string | null;
                    "consumed_at": string | null;
                    "created_at": string;
                    "expires_at": string;
                    "failed_attempts": number;
                    "id": string;
                    "locked_until": string | null;
                    "otp_hash": string | null;
                    "phone": string;
                    "phone_hash": string | null;
                    "phone_masked": string | null;
                    "status": string;
                    "used_at": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "code"?: string | null;
                    "code_challenge"?: string | null;
                    "consumed_at"?: string | null;
                    "created_at"?: string;
                    "expires_at": string;
                    "failed_attempts"?: number;
                    "id"?: string;
                    "locked_until"?: string | null;
                    "otp_hash"?: string | null;
                    "phone": string;
                    "phone_hash"?: string | null;
                    "phone_masked"?: string | null;
                    "status"?: string;
                    "used_at"?: string | null;
                };
                Update: {
                    "code"?: string | null;
                    "code_challenge"?: string | null;
                    "consumed_at"?: string | null;
                    "created_at"?: string;
                    "expires_at"?: string;
                    "failed_attempts"?: number;
                    "id"?: string;
                    "locked_until"?: string | null;
                    "otp_hash"?: string | null;
                    "phone"?: string;
                    "phone_hash"?: string | null;
                    "phone_masked"?: string | null;
                    "status"?: string;
                    "used_at"?: string | null;
                };
                Relationships: [
                ];
            };
            "yandex_oauth_states": {
                Row: {
                    "expires_at": string;
                    "flow": string;
                    "return_path": string;
                    "state_hash": string;
                    "user_id": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "expires_at"?: string;
                    "flow": string;
                    "return_path"?: string;
                    "state_hash": string;
                    "user_id"?: string | null;
                };
                Update: {
                    "expires_at"?: string;
                    "flow"?: string;
                    "return_path"?: string;
                    "state_hash"?: string;
                    "user_id"?: string | null;
                };
                Relationships: [
                    {
                        foreignKeyName: "yandex_oauth_states_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
        };
        Views: {
            "auth_users_view": {
                Row: {
                    "created_at": string | null;
                    "email": string | null;
                    "full_name": string | null;
                    "id": string;
                    "is_suspended": boolean | null;
                    "phone": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "created_at"?: string | null;
                    "email"?: string | null;
                    "full_name"?: never;
                    "id"?: string | null;
                    "is_suspended"?: never;
                    "phone"?: string | null;
                };
                Update: {
                    "created_at"?: string | null;
                    "email"?: string | null;
                    "full_name"?: never;
                    "id"?: string | null;
                    "is_suspended"?: never;
                    "phone"?: string | null;
                };
                Relationships: [
                ];
            };
            "current_staff_branch": {
                Row: {
                    "branch_id": string;
                    "staff_id": string;
                };
                ComputedFields: never;
                Relationships: [
                ];
            };
            "current_user_roles": {
                Row: {
                    "biz_id": string | null;
                    "role_key": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Relationships: [
                    {
                        foreignKeyName: "user_roles_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_roles_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "geography_columns": {
                Row: {
                    "coord_dimension": number | null;
                    "f_geography_column": unknown;
                    "f_table_catalog": unknown;
                    "f_table_name": unknown;
                    "f_table_schema": unknown;
                    "srid": number | null;
                    "type": string | null;
                };
                ComputedFields: never;
                Relationships: [
                ];
            };
            "geometry_columns": {
                Row: {
                    "coord_dimension": number | null;
                    "f_geometry_column": unknown;
                    "f_table_catalog": string | null;
                    "f_table_name": unknown;
                    "f_table_schema": unknown;
                    "srid": number | null;
                    "type": string | null;
                };
                ComputedFields: never;
                Insert: {
                    "coord_dimension"?: number | null;
                    "f_geometry_column"?: unknown;
                    "f_table_catalog"?: string | null;
                    "f_table_name"?: unknown;
                    "f_table_schema"?: unknown;
                    "srid"?: number | null;
                    "type"?: string | null;
                };
                Update: {
                    "coord_dimension"?: number | null;
                    "f_geometry_column"?: unknown;
                    "f_table_catalog"?: string | null;
                    "f_table_name"?: unknown;
                    "f_table_schema"?: unknown;
                    "srid"?: number | null;
                    "type"?: string | null;
                };
                Relationships: [
                ];
            };
            "user_roles_legacy": {
                Row: {
                    "biz_id": string | null;
                    "role": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Relationships: [
                    {
                        foreignKeyName: "user_roles_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_roles_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
            "user_roles_with_user": {
                Row: {
                    "biz_id": string | null;
                    "email": string | null;
                    "full_name": string | null;
                    "phone": string | null;
                    "role_key": string;
                    "role_name": string;
                    "user_id": string;
                };
                ComputedFields: never;
                Relationships: [
                    {
                        foreignKeyName: "user_roles_biz_id_fkey";
                        columns: [
                            "biz_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "businesses";
                        referencedColumns: [
                            "id"
                        ];
                    },
                    {
                        foreignKeyName: "user_roles_user_id_fkey";
                        columns: [
                            "user_id"
                        ];
                        isOneToOne: false;
                        referencedRelation: "auth_users_view";
                        referencedColumns: [
                            "id"
                        ];
                    }
                ];
            };
        };
        Functions: {
            "_assert_booking_transition_access": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: {
                    "biz_id": string;
                    "branch_id": string;
                    "client_email": string | null;
                    "client_id": string | null;
                    "client_locale": string | null;
                    "client_name": string | null;
                    "client_note": string | null;
                    "client_phone": string | null;
                    "created_at": string | null;
                    "created_via": string | null;
                    "end_at": string;
                    "expires_at": string | null;
                    "for_other": boolean;
                    "id": string;
                    "notification_revision": number;
                    "off_calendar": boolean;
                    "price_from": number | null;
                    "price_to": number | null;
                    "promotion_applied": Json | null;
                    "service_id": string;
                    "source": string | null;
                    "staff_id": string;
                    "start_at": string;
                    "status": Database["public"]['Enums']["booking_status"];
                    "subscription_applied": Json | null;
                    "time_range": unknown;
                };
                SetofOptions: {
                    from: "*";
                    to: "bookings";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "_assert_internal_booking_access": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_staff_id": string;
                };
                Returns: undefined;
            };
            "_claim_booking_notifications": {
                Args: {
                    "p_exclude_ids": (string)[];
                    "p_lease_seconds": number;
                    "p_limit": number;
                };
                Returns: {
                    "attempts": number;
                    "available_at": string;
                    "booking_id": string;
                    "booking_revision": number;
                    "completed_at": string | null;
                    "created_at": string;
                    "event_type": string;
                    "id": string;
                    "last_error_code": string | null;
                    "lease_token": string | null;
                    "lease_until": string | null;
                    "payloads_pruned_at": string | null;
                    "prepared_at": string | null;
                    "status": string;
                }[];
                SetofOptions: {
                    from: "*";
                    to: "booking_notification_outbox";
                    isOneToOne: false;
                    isSetofReturn: true;
                };
            };
            "_confirm_booking_transition": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: undefined;
            };
            "_confirm_created_booking": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                };
                Returns: undefined;
            };
            "_hold_complex_slot_for_actor": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_services": Json;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "_hold_slot_for_actor": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_service_id": string;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "_internal_booking_actor_allowed": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_staff": string;
                };
                Returns: boolean;
            };
            "_locked_whatsapp_inbox": {
                Args: {
                    "p_id": string;
                    "p_token": string;
                };
                Returns: {
                    "attempts": number;
                    "available_at": string;
                    "booking_number": number | null;
                    "command": string | null;
                    "command_receipt": Json | null;
                    "completed_at": string | null;
                    "created_at": string;
                    "id": string;
                    "last_error_code": string | null;
                    "lease_token": string | null;
                    "lease_until": string | null;
                    "message_id": string;
                    "message_text": string | null;
                    "message_type": string | null;
                    "payload_hash": string;
                    "provider_reply_id": string | null;
                    "provider_timestamp": string;
                    "pruned_at": string | null;
                    "receiver": string;
                    "reply_payload": Json | null;
                    "reply_started_at": string | null;
                    "sender": string | null;
                    "status": string;
                };
                SetofOptions: {
                    from: "*";
                    to: "whatsapp_inbox";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "_postgis_deprecate": {
                Args: {
                    "newname": string;
                    "oldname": string;
                    "version": string;
                };
                Returns: undefined;
            };
            "_postgis_index_extent": {
                Args: {
                    "col": string;
                    "tbl": unknown;
                };
                Returns: unknown;
            };
            "_postgis_pgsql_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "_postgis_scripts_pgsql_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "_postgis_selectivity": {
                Args: {
                    "att_name": string;
                    "geom": unknown;
                    "mode"?: string;
                    "tbl": unknown;
                };
                Returns: number;
            };
            "_postgis_stats": {
                Args: {
                    ""?: string;
                    "att_name": string;
                    "tbl": unknown;
                };
                Returns: string;
            };
            "_require_whatsapp_inbox_service": {
                Args: Record<PropertyKey, never>;
                Returns: undefined;
            };
            "_st_3dintersects": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_contains": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_containsproperly": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_coveredby": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                };
                Returns: boolean;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_covers": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                };
                Returns: boolean;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_crosses": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_dwithin": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                    "tolerance": number;
                    "use_spheroid"?: boolean;
                };
                Returns: boolean;
            };
            "_st_equals": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_intersects": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_linecrossingdirection": {
                Args: {
                    "line1": unknown;
                    "line2": unknown;
                };
                Returns: number;
            };
            "_st_longestline": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "_st_maxdistance": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "_st_orderingequals": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_overlaps": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_sortablehash": {
                Args: {
                    "geom": unknown;
                };
                Returns: number;
            };
            "_st_touches": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_st_voronoi": {
                Args: {
                    "clip"?: unknown;
                    "g1": unknown;
                    "return_polygons"?: boolean;
                    "tolerance"?: number;
                };
                Returns: unknown;
            };
            "_st_within": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "_staff_performs_service": {
                Args: {
                    "p_branch_id": string;
                    "p_service_id": string;
                    "p_staff_id": string;
                };
                Returns: boolean;
            };
            "accept_administrator_invitation": {
                Args: {
                    "p_actor": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "accept_billing_offer": {
                Args: {
                    "p_biz": string;
                    "p_ip": string;
                    "p_offer_version": string;
                    "p_user": string;
                    "p_user_agent": string;
                };
                Returns: Json;
            };
            "accept_staff_invitation": {
                Args: {
                    "p_invitation_id": string;
                    "p_user_id": string;
                };
                Returns: Json;
            };
            "accept_staff_invitation_link": {
                Args: {
                    "p_actor": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "addauth": {
                Args: {
                    "": string;
                };
                Returns: boolean;
            };
            "addgeometrycolumn": {
                Args: {
                    "catalog_name": string;
                    "column_name": string;
                    "new_dim": number;
                    "new_srid_in": number;
                    "new_type": string;
                    "schema_name": string;
                    "table_name": string;
                    "use_typmod"?: boolean;
                };
                Returns: string;
            } | {
                Args: {
                    "column_name": string;
                    "new_dim": number;
                    "new_srid": number;
                    "new_type": string;
                    "schema_name": string;
                    "table_name": string;
                    "use_typmod"?: boolean;
                };
                Returns: string;
            } | {
                Args: {
                    "column_name": string;
                    "new_dim": number;
                    "new_srid": number;
                    "new_type": string;
                    "table_name": string;
                    "use_typmod"?: boolean;
                };
                Returns: string;
            };
            "adjust_closed_shift_hours_command": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_calculation": Json;
                    "p_expected_revision": number;
                    "p_hours_worked": number;
                    "p_shift_id": string;
                };
                Returns: Json;
            };
            "admin_bookings_by_week": {
                Args: {
                    "p_weeks"?: number;
                };
                Returns: Json;
            };
            "admin_funnel_report": {
                Args: {
                    "p_biz_id"?: string;
                    "p_from": string;
                    "p_source"?: string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "admin_launch_report": {
                Args: {
                    "p_days": number;
                };
                Returns: Json;
            };
            "admin_list_users": {
                Args: {
                    "p_actor_id": string;
                    "p_limit"?: number;
                    "p_offset"?: number;
                    "p_q"?: string;
                    "p_status"?: string;
                };
                Returns: Json;
            };
            "admin_set_subscription": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_cycle": string;
                    "p_period_end": string;
                    "p_plan": string;
                    "p_reason": string;
                    "p_status": string;
                };
                Returns: Json;
            };
            "admin_user_stats": {
                Args: {
                    "p_actor_id": string;
                };
                Returns: Json;
            };
            "administrator_add_client": {
                Args: {
                    "p_actor": string;
                    "p_branch": string;
                    "p_name": string;
                    "p_phone": string;
                };
                Returns: string;
            };
            "administrator_client_phone": {
                Args: {
                    "p_actor": string;
                    "p_booking": string;
                };
                Returns: string;
            };
            "administrator_invitation": {
                Args: {
                    "p_actor": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "ai_spending": {
                Args: {
                    "p_now"?: string;
                };
                Returns: Json;
            };
            "ai_spending_told": {
                Args: {
                    "p_micro_usd": number;
                    "p_month": string;
                };
                Returns: undefined;
            };
            "anonymize_inactive_profiles_pii": {
                Args: {
                    "p_inactive_days"?: number;
                };
                Returns: number;
            };
            "anonymize_old_bookings_pii": {
                Args: {
                    "p_older_than_days"?: number;
                };
                Returns: number;
            };
            "apply_promotion_to_booking": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "apply_visit_package_to_booking": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "apply_visit_package_to_booking_impl_20261109": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "approve_staff_application": {
                Args: {
                    "p_application_id": string;
                    "p_branch_id": string;
                    "p_is_active"?: boolean;
                    "p_reviewer_user_id": string;
                };
                Returns: {
                    "biz_id": string;
                    "branch_id": string;
                    "staff_id": string;
                }[];
            };
            "assert_booking_finance_access": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: undefined;
            };
            "assert_booking_within_horizon": {
                Args: {
                    "p_biz_id": string;
                    "p_start": string;
                };
                Returns: undefined;
            };
            "assert_client_booking_limits": {
                Args: {
                    "p_biz_id": string;
                    "p_client_id": string;
                };
                Returns: undefined;
            };
            "assert_finance_access": {
                Args: {
                    "p_actor_id"?: string;
                    "p_biz_id": string;
                    "p_staff_id"?: string;
                };
                Returns: undefined;
            };
            "assert_guest_booking_limits": {
                Args: {
                    "p_biz_id": string;
                    "p_phone": string;
                };
                Returns: undefined;
            };
            "assistant_cancel_booking_draft": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_id": string;
                };
                Returns: Json;
            };
            "assistant_claim_booking_draft": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_contact"?: Json;
                    "p_id": string;
                };
                Returns: Json;
            };
            "assistant_create_booking_draft": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_payload": Json;
                    "p_summary": Json;
                };
                Returns: Json;
            };
            "assistant_finish_booking_draft": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_booking_id": string;
                    "p_id": string;
                };
                Returns: Json;
            };
            "assistant_lapsed_clients": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_limit": number;
                    "p_min_days": number;
                };
                Returns: Json;
            };
            "assistant_quota": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "assistant_reserve_question": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "assistant_settle_question": {
                Args: {
                    "p_biz": string;
                    "p_cache_read_tokens"?: number;
                    "p_cost_micro_usd"?: number;
                    "p_error_code"?: string;
                    "p_input_tokens"?: number;
                    "p_model"?: string;
                    "p_output_tokens"?: number;
                    "p_status": string;
                    "p_tool_rounds"?: number;
                    "p_usage_id": string;
                };
                Returns: boolean;
            };
            "assistant_sweep_booking_drafts": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "assistant_upcoming_load": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch_id"?: string;
                    "p_days": number;
                };
                Returns: Json;
            };
            "begin_booking_notification_delivery": {
                Args: {
                    "p_delivery_key": string;
                    "p_event_id": string;
                    "p_lease_token": string;
                };
                Returns: string;
            };
            "begin_whatsapp_inbox_reply": {
                Args: {
                    "p_id": string;
                    "p_token": string;
                };
                Returns: undefined;
            };
            "billing_daily_tick": {
                Args: {
                    "p_now": string;
                };
                Returns: Json;
            };
            "booking_cancel_request_notice": {
                Args: {
                    "p_event_id": string;
                };
                Returns: Json;
            };
            "booking_cancel_requests_open": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                };
                Returns: Json;
            };
            "booking_cancellation": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "booking_day_closed": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: boolean;
            };
            "booking_history": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "booking_horizon_days": {
                Args: Record<PropertyKey, never>;
                Returns: number;
            };
            "booking_move_notice": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "booking_move_options": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                    "p_day": string;
                };
                Returns: Json;
            };
            "booking_notification_backlog_health": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "booking_receipt_public": {
                Args: {
                    "p_id": string;
                };
                Returns: {
                    "end_at": string;
                    "id": string;
                    "salon": Json;
                    "services": Json;
                    "staff_name": string;
                    "start_at": string;
                    "status": Database["public"]['Enums']["booking_status"];
                    "tz": string;
                }[];
            };
            "bookings_to_decide": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_staff"?: string;
                };
                Returns: Json;
            };
            "branch_admins_effective": {
                Args: {
                    "p_branch_id": string;
                };
                Returns: {
                    "source": string;
                    "user_id": string;
                }[];
            };
            "branch_closures_ahead": {
                Args: {
                    "p_branches": (string)[];
                    "p_from": string;
                };
                Returns: Json;
            };
            "branch_closures_for_manager": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "branch_promotion_is_public": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_params": Json;
                    "p_type": Database["public"]['Enums']["promotion_type"];
                    "p_valid_from": string;
                    "p_valid_to": string;
                };
                Returns: boolean;
            };
            "business_administrators": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "business_client_audit_page": {
                Args: {
                    "p_biz_id": string;
                    "p_key": string;
                    "p_limit"?: number;
                    "p_offset"?: number;
                };
                Returns: Json;
            };
            "business_client_card": {
                Args: {
                    "p_biz_id": string;
                    "p_history_limit"?: number;
                    "p_history_offset"?: number;
                    "p_key": string;
                    "p_locale"?: string;
                };
                Returns: Json;
            };
            "business_client_delete_guest_data": {
                Args: {
                    "p_biz_id": string;
                    "p_confirm_last4": string;
                    "p_key": string;
                };
                Returns: Json;
            };
            "business_client_merge": {
                Args: {
                    "p_biz_id": string;
                    "p_source_key": string;
                    "p_target_key": string;
                };
                Returns: Json;
            };
            "business_client_note_create": {
                Args: {
                    "p_biz_id": string;
                    "p_body": string;
                    "p_booking_id"?: string;
                    "p_key": string;
                    "p_pinned"?: boolean;
                };
                Returns: Json;
            };
            "business_client_note_delete": {
                Args: {
                    "p_biz_id": string;
                    "p_note_id": string;
                };
                Returns: Json;
            };
            "business_client_note_update": {
                Args: {
                    "p_biz_id": string;
                    "p_body": string;
                    "p_expected_updated_at": string;
                    "p_note_id": string;
                    "p_pinned": boolean;
                };
                Returns: Json;
            };
            "business_client_pinned": {
                Args: {
                    "p_biz_id": string;
                    "p_booking_ids": (string)[];
                };
                Returns: Json;
            };
            "business_client_unmerge": {
                Args: {
                    "p_biz_id": string;
                    "p_key": string;
                };
                Returns: Json;
            };
            "business_clients_import": {
                Args: {
                    "p_apply"?: boolean;
                    "p_biz_id": string;
                    "p_rows": Json;
                };
                Returns: Json;
            };
            "business_clients_page": {
                Args: {
                    "p_biz_id": string;
                    "p_limit"?: number;
                    "p_offset"?: number;
                    "p_search"?: string;
                    "p_sort"?: string;
                };
                Returns: Json;
            };
            "business_entitlements": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "business_favorite_stats": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "business_finance_obligations": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "business_is_bookable": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: boolean;
            };
            "business_plan_access": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "business_reports": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_from": string;
                    "p_locale"?: string;
                    "p_sections"?: (string)[];
                    "p_staff_id"?: string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "business_section_obligations": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "business_sections_for_member": {
                Args: {
                    "p_actor": string;
                    "p_biz"?: string;
                    "p_staff"?: string;
                };
                Returns: Json;
            };
            "business_whatsapp_allowance": {
                Args: {
                    "p_biz": string;
                };
                Returns: number;
            };
            "calculate_biz_day_metrics": {
                Args: {
                    "p_biz_id": string;
                    "p_metric_date": string;
                };
                Returns: undefined;
            };
            "calculate_biz_rating": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: number;
            };
            "calculate_branch_day_metrics": {
                Args: {
                    "p_branch_id": string;
                    "p_metric_date": string;
                };
                Returns: undefined;
            };
            "calculate_branch_rating": {
                Args: {
                    "p_branch_id": string;
                };
                Returns: number;
            };
            "calculate_staff_day_metrics": {
                Args: {
                    "p_metric_date": string;
                    "p_staff_id": string;
                };
                Returns: undefined;
            };
            "calculate_staff_rating": {
                Args: {
                    "p_staff_id": string;
                };
                Returns: number;
            };
            "can_edit_review": {
                Args: {
                    "p_id": string;
                };
                Returns: boolean;
            };
            "can_review": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: boolean;
            };
            "can_use_promotion": {
                Args: {
                    "p_booking_id": string;
                    "p_branch_id": string;
                    "p_client_id": string;
                    "p_promotion_id": string;
                };
                Returns: boolean;
            };
            "cancel_administrator_invitation": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_invitation": string;
                };
                Returns: boolean;
            };
            "cancel_booking": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: undefined;
            };
            "cancel_booking_by_business": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_booking_id": string;
                    "p_reason_code"?: string;
                    "p_reason_text"?: string;
                };
                Returns: Json;
            };
            "cancel_booking_by_chat_guest": {
                Args: {
                    "p_booking_id": string;
                    "p_phone_hash": string;
                };
                Returns: Json;
            };
            "cancel_booking_by_client": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "cancel_booking_by_guest": {
                Args: {
                    "p_booking_id": string;
                    "p_phone_end": string;
                };
                Returns: Json;
            };
            "cancel_business_role_application": {
                Args: {
                    "p_application_id": string;
                    "p_user_id": string;
                };
                Returns: boolean;
            };
            "cancel_day_off": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_claim": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "cancel_gift_certificate": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_certificate_id": string;
                    "p_expected_refund": number;
                    "p_reason": string;
                    "p_version": number;
                };
                Returns: Json;
            };
            "cancel_staff_invitation_link": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_staff": string;
                };
                Returns: boolean;
            };
            "cancel_staff_time_off_request": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_request": string;
                };
                Returns: Json;
            };
            "cancel_visit_package_sale": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_expected_refund"?: number;
                    "p_package_id": string;
                    "p_reason": string;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "cat_remove_slug": {
                Args: {
                    "the_slug": string;
                };
                Returns: number;
            };
            "cat_replace_slug": {
                Args: {
                    "new_slug": string;
                    "old_slug": string;
                };
                Returns: number;
            };
            "categories_with_usage_v2": {
                Args: Record<PropertyKey, never>;
                Returns: {
                    "id": string;
                    "is_active": boolean;
                    "name_ru": string;
                    "slug": string;
                    "usage_count": number;
                }[];
            };
            "check_user_lifecycle_request": {
                Args: Record<PropertyKey, never>;
                Returns: undefined;
            };
            "claim_booking_notification": {
                Args: {
                    "p_event_id": string;
                    "p_lease_seconds": number;
                };
                Returns: Json;
            };
            "claim_booking_notification_batch": {
                Args: {
                    "p_exclude_ids": (string)[];
                    "p_lease_seconds": number;
                    "p_limit": number;
                };
                Returns: Json;
            };
            "claim_day_off": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_day": string;
                    "p_force"?: boolean;
                    "p_mode": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "claim_day_off_notifications": {
                Args: {
                    "p_id"?: string;
                    "p_lease_seconds"?: number;
                    "p_limit"?: number;
                };
                Returns: {
                    "attempts": number;
                    "biz_id": string;
                    "claim_id": string | null;
                    "created_at": string;
                    "dedupe_key": string;
                    "event": string;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "payload": NonNullable<Json>;
                    "recipient_user_ids": (string)[];
                    "sent_at": string | null;
                    "sent_user_ids": (string)[];
                    "status": string;
                    "updated_at": string;
                }[];
                SetofOptions: {
                    from: "*";
                    to: "day_off_notification_outbox";
                    isOneToOne: false;
                    isSetofReturn: true;
                };
            };
            "claim_overdue_staff_shifts": {
                Args: {
                    "p_claim_token": string;
                    "p_limit"?: number;
                    "p_now"?: string;
                };
                Returns: Json;
            };
            "claim_shift_notifications": {
                Args: {
                    "p_lease_seconds"?: number;
                    "p_limit"?: number;
                    "p_shift_id"?: string;
                };
                Returns: {
                    "attempts": number;
                    "biz_id": string;
                    "created_at": string;
                    "event": string;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "recipient_user_ids": (string)[];
                    "sent_at": string | null;
                    "sent_user_ids": (string)[];
                    "shift_id": string;
                    "status": string;
                    "updated_at": string;
                }[];
                SetofOptions: {
                    from: "*";
                    to: "shift_notification_outbox";
                    isOneToOne: false;
                    isSetofReturn: true;
                };
            };
            "claim_supply_notifications": {
                Args: {
                    "p_id"?: string;
                    "p_lease_seconds"?: number;
                    "p_limit"?: number;
                };
                Returns: {
                    "attempts": number;
                    "biz_id": string;
                    "branch_id": string;
                    "created_at": string;
                    "dedupe_key": string;
                    "event": string;
                    "id": string;
                    "last_error": string | null;
                    "lease_expires_at": string | null;
                    "lease_token": string | null;
                    "next_attempt_at": string;
                    "payload": NonNullable<Json>;
                    "recipient_user_ids": (string)[];
                    "round_id": string | null;
                    "sent_at": string | null;
                    "sent_user_ids": (string)[];
                    "status": string;
                    "updated_at": string;
                }[];
                SetofOptions: {
                    from: "*";
                    to: "supply_notification_outbox";
                    isOneToOne: false;
                    isSetofReturn: true;
                };
            };
            "claim_whatsapp_inbox": {
                Args: {
                    "p_limit"?: number;
                    "p_receiver": string;
                };
                Returns: {
                    "attempts": number;
                    "id": string;
                    "lease_token": string;
                }[];
            };
            "cleanup_expired_telegram_mobile_auth_attempts": {
                Args: {
                    "p_keep_minutes"?: number;
                };
                Returns: number;
            };
            "cleanup_expired_whatsapp_otp_codes": {
                Args: {
                    "p_keep_minutes"?: number;
                };
                Returns: number;
            };
            "cleanup_old_api_metrics": {
                Args: {
                    "p_keep_days"?: number;
                };
                Returns: number;
            };
            "cleanup_old_finance_logs": {
                Args: {
                    "p_keep_days"?: number;
                };
                Returns: number;
            };
            "cleanup_old_funnel_events": {
                Args: {
                    "p_keep_days"?: number;
                };
                Returns: number;
            };
            "cleanup_telegram_profile_links": {
                Args: Record<PropertyKey, never>;
                Returns: undefined;
            };
            "client_assistant_adopt_guest_draft": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_guest_hash": string;
                    "p_id": string;
                };
                Returns: boolean;
            };
            "client_assistant_cancel_booking_draft": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_id": string;
                };
                Returns: Json;
            };
            "client_assistant_cancel_guest_draft": {
                Args: {
                    "p_biz": string;
                    "p_guest_hash": string;
                    "p_id": string;
                };
                Returns: Json;
            };
            "client_assistant_channel_usage": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "client_assistant_claim_booking_draft": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_id": string;
                };
                Returns: Json;
            };
            "client_assistant_create_booking_draft": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_payload": Json;
                    "p_summary": Json;
                };
                Returns: Json;
            };
            "client_assistant_create_guest_draft": {
                Args: {
                    "p_biz": string;
                    "p_guest_hash": string;
                    "p_payload": Json;
                    "p_summary": Json;
                };
                Returns: Json;
            };
            "client_assistant_finish_booking_draft": {
                Args: {
                    "p_biz": string;
                    "p_booking_id": string;
                    "p_client": string;
                    "p_id": string;
                };
                Returns: Json;
            };
            "client_assistant_reserve_guest_message": {
                Args: {
                    "p_biz": string;
                    "p_guest_hash": string;
                };
                Returns: Json;
            };
            "client_assistant_reserve_message": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                };
                Returns: Json;
            };
            "client_assistant_set_enabled": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_enabled": boolean;
                };
                Returns: Json;
            };
            "client_assistant_settings": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "client_assistant_settle_message": {
                Args: {
                    "p_biz": string;
                    "p_cache_read_tokens"?: number;
                    "p_cost_micro_usd"?: number;
                    "p_error_code"?: string;
                    "p_input_tokens"?: number;
                    "p_model"?: string;
                    "p_output_tokens"?: number;
                    "p_status": string;
                    "p_tool_rounds"?: number;
                    "p_usage_id": string;
                };
                Returns: boolean;
            };
            "client_assistant_status": {
                Args: {
                    "p_biz": string;
                };
                Returns: Json;
            };
            "client_booking_move_starts": {
                Args: {
                    "p_booking_id": string;
                    "p_day": string;
                };
                Returns: Json;
            };
            "client_chat_claim_notices": {
                Args: {
                    "p_lease_seconds"?: number;
                    "p_limit"?: number;
                };
                Returns: {
                    "audience": string;
                    "biz_id": string;
                    "client_id": string;
                    "id": string;
                    "lease_token": string;
                    "sent_user_ids": (string)[];
                    "thread_id": string;
                }[];
            };
            "client_chat_client_close": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                };
                Returns: boolean;
            };
            "client_chat_client_send": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_text": string;
                };
                Returns: Json;
            };
            "client_chat_finish_notice": {
                Args: {
                    "p_due_at"?: string;
                    "p_error"?: string;
                    "p_id": string;
                    "p_lease_token": string;
                    "p_outcome": string;
                    "p_sent_user_ids"?: (string)[];
                };
                Returns: string;
            };
            "client_chat_inbox": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "client_chat_read": {
                Args: {
                    "p_actor": string;
                    "p_thread": string;
                };
                Returns: Json;
            };
            "client_chat_read_own": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                };
                Returns: Json;
            };
            "client_chat_set_enabled": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_enabled": boolean;
                };
                Returns: Json;
            };
            "client_chat_settings": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "client_chat_staff_close": {
                Args: {
                    "p_actor": string;
                    "p_thread": string;
                };
                Returns: Json;
            };
            "client_chat_staff_send": {
                Args: {
                    "p_actor": string;
                    "p_text": string;
                    "p_thread": string;
                };
                Returns: Json;
            };
            "client_chat_start": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_history"?: Json;
                    "p_text": string;
                };
                Returns: Json;
            };
            "client_chat_status": {
                Args: {
                    "p_biz": string;
                    "p_client"?: string;
                };
                Returns: Json;
            };
            "client_chat_sweep": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "client_chat_telegram_open": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                };
                Returns: boolean;
            };
            "client_chat_telegram_sent": {
                Args: {
                    "p_message": number;
                    "p_thread": string;
                };
                Returns: undefined;
            };
            "client_chat_telegram_start": {
                Args: {
                    "p_biz": string;
                    "p_client": string;
                    "p_history"?: Json;
                    "p_text": string;
                };
                Returns: Json;
            };
            "client_chat_telegram_unsent": {
                Args: {
                    "p_thread": string;
                };
                Returns: Json;
            };
            "close_branches": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branches": (string)[];
                    "p_close_with_bookings"?: boolean;
                    "p_from": string;
                    "p_note"?: string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "close_staff_shift_command": {
                Args: {
                    "p_actor_id": string;
                    "p_calculation": Json;
                    "p_expected_revision": number;
                    "p_expected_settings": Json;
                    "p_shift_id": string;
                };
                Returns: Json;
            };
            "close_staff_shift_safe": {
                Args: {
                    "p_closed_at"?: string;
                    "p_consumables_amount"?: number;
                    "p_guaranteed_amount"?: number;
                    "p_hourly_rate"?: number;
                    "p_hours_worked"?: number;
                    "p_master_share"?: number;
                    "p_percent_master"?: number;
                    "p_percent_salon"?: number;
                    "p_salon_share"?: number;
                    "p_shift_id": string;
                    "p_topup_amount"?: number;
                    "p_total_amount"?: number;
                };
                Returns: Json;
            };
            "compute_staff_rankings": {
                Args: {
                    "p_actor"?: string;
                    "p_force"?: boolean;
                    "p_kind": string;
                    "p_start": string;
                };
                Returns: Json;
            };
            "confirm_billing_payment": {
                Args: {
                    "p_actor": string;
                    "p_kkm_receipt_no": string;
                    "p_payment": string;
                };
                Returns: Json;
            };
            "confirm_booking": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: undefined;
            };
            "consume_mobile_session_grant": {
                Args: {
                    "p_code_challenge": string;
                    "p_code_hash": string;
                };
                Returns: string;
            };
            "consume_whatsapp_mobile_otp": {
                Args: {
                    "p_attempt_id": string;
                    "p_code_challenge": string;
                    "p_otp_hash": string;
                };
                Returns: boolean;
            };
            "consume_yandex_oauth_state": {
                Args: {
                    "p_flow": string;
                    "p_state_hash": string;
                    "p_user_id": string;
                };
                Returns: Json;
            };
            "correct_booking_status_command": {
                Args: {
                    "p_actor_id": string;
                    "p_amount"?: number;
                    "p_apply"?: boolean;
                    "p_attended": boolean;
                    "p_biz_id": string;
                    "p_booking_id": string;
                    "p_expected_revision"?: number;
                    "p_payment_method"?: string;
                    "p_reason": string;
                };
                Returns: Json;
            };
            "create_administrator_invitation": {
                Args: {
                    "p_actor": string;
                    "p_all_branches": boolean;
                    "p_biz": string;
                    "p_branch_ids": (string)[];
                    "p_target": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "create_billing_promo_code": {
                Args: {
                    "p_actor": string;
                    "p_code": string;
                    "p_description": string;
                    "p_fixed_tyiyn": number;
                    "p_max_uses": number;
                    "p_percent": number;
                    "p_valid_until": string;
                };
                Returns: Json;
            };
            "create_confirmed_booking": {
                Args: {
                    "p_actor_id": string;
                    "p_guest_secret": string;
                    "p_payload": Json;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "create_internal_booking": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_client_id"?: string;
                    "p_client_name"?: string;
                    "p_client_phone"?: string;
                    "p_minutes": number;
                    "p_service_id": string;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "create_internal_booking_request": {
                Args: {
                    "p_actor_id": string;
                    "p_payload": Json;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "create_internal_complex_booking": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_client_email"?: string;
                    "p_client_id"?: string;
                    "p_client_name"?: string;
                    "p_client_phone"?: string;
                    "p_services": Json;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "create_mobile_session_grant": {
                Args: {
                    "p_code_challenge": string;
                    "p_code_hash": string;
                    "p_user_id": string;
                };
                Returns: undefined;
            };
            "create_staff_absence": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_close_with_bookings"?: boolean;
                    "p_confirm_over_rule"?: boolean;
                    "p_from": string;
                    "p_reason": string;
                    "p_staff": string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "create_staff_invitation_link": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_staff": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "create_yandex_oauth_state": {
                Args: {
                    "p_flow": string;
                    "p_return_path": string;
                    "p_state_hash": string;
                    "p_user_id": string;
                };
                Returns: undefined;
            };
            "dashboard_bookings_page": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_limit"?: number;
                    "p_offset"?: number;
                    "p_search"?: string;
                    "p_staff_id"?: string;
                    "p_start_before"?: string;
                    "p_start_from"?: string;
                    "p_status"?: string;
                };
                Returns: Json;
            };
            "database_size_health": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "day_off_board": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "day_off_log_page": {
                Args: {
                    "p_actor": string;
                    "p_before_id"?: number;
                    "p_biz": string;
                    "p_limit"?: number;
                    "p_week_start": string;
                };
                Returns: Json;
            };
            "day_off_team_board": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_week_start": string;
                };
                Returns: Json;
            };
            "decide_booking_cancel_request": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                    "p_decision": string;
                    "p_reason_code"?: string;
                    "p_reason_text"?: string;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "decide_staff_time_off_request": {
                Args: {
                    "p_actor": string;
                    "p_approve": boolean;
                    "p_biz": string;
                    "p_close_with_bookings"?: boolean;
                    "p_confirm_over_rule"?: boolean;
                    "p_note"?: string;
                    "p_request": string;
                };
                Returns: Json;
            };
            "decline_staff_invitation": {
                Args: {
                    "p_invitation_id": string;
                    "p_user_id": string;
                };
                Returns: undefined;
            };
            "defer_review_request_quiet_hours": {
                Args: {
                    "p_event_id": string;
                    "p_lease_token": string;
                };
                Returns: string;
            };
            "delete_branch_without_history": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                };
                Returns: undefined;
            };
            "delete_business_without_history": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: undefined;
            };
            "delete_staff_without_history": {
                Args: {
                    "p_biz_id": string;
                    "p_staff_id": string;
                };
                Returns: undefined;
            };
            "desk_activity": {
                Args: {
                    "p_key_hash": string;
                    "p_unlock": string;
                };
                Returns: boolean;
            };
            "desk_close_mine": {
                Args: {
                    "p_user": string;
                };
                Returns: boolean;
            };
            "desk_code_state": {
                Args: {
                    "p_code_hash": string;
                    "p_user": string;
                };
                Returns: Json;
            };
            "desk_code_use": {
                Args: {
                    "p_as": string;
                    "p_code_hash": string;
                    "p_locale": string;
                    "p_name": string;
                    "p_number": number;
                    "p_phone": string;
                    "p_user": string;
                };
                Returns: Json;
            };
            "desk_command": {
                Args: {
                    "p_args": Json;
                    "p_command": string;
                    "p_key_hash": string;
                    "p_unlock": string;
                };
                Returns: Json;
            };
            "desk_context": {
                Args: {
                    "p_key_hash": string;
                    "p_unlock": string;
                };
                Returns: Json;
            };
            "desk_day": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_day": string;
                };
                Returns: Json;
            };
            "desk_device_change": {
                Args: {
                    "p_action": string;
                    "p_actor": string;
                    "p_biz": string;
                    "p_device": string;
                    "p_name"?: string;
                };
                Returns: boolean;
            };
            "desk_door": {
                Args: {
                    "p_active": boolean;
                    "p_key_hash": string;
                    "p_page_hash": string;
                    "p_showing": string;
                };
                Returns: Json;
            };
            "desk_door_code": {
                Args: {
                    "p_code_hash": string;
                    "p_key_hash": string;
                    "p_number": number;
                    "p_page_hash": string;
                };
                Returns: boolean;
            };
            "desk_enabled": {
                Args: {
                    "p_biz": string;
                };
                Returns: boolean;
            };
            "desk_lock": {
                Args: {
                    "p_key_hash": string;
                    "p_unlock": string;
                };
                Returns: boolean;
            };
            "desk_locked_day": {
                Args: {
                    "p_day": string;
                    "p_key_hash": string;
                };
                Returns: Json;
            };
            "desk_notice_sent": {
                Args: {
                    "p_id": string;
                };
                Returns: undefined;
            };
            "desk_notices_claim": {
                Args: {
                    "p_limit": number;
                };
                Returns: {
                    "action": string;
                    "attempts": number;
                    "biz_id": string;
                    "id": string;
                }[];
            };
            "desk_overview": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_label": string;
                };
                Returns: Json;
            };
            "desk_pair_approve": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_code_hash": string;
                    "p_name": string;
                };
                Returns: boolean;
            };
            "desk_pair_claim": {
                Args: {
                    "p_claim_hash": string;
                    "p_key_hash": string;
                };
                Returns: string;
            };
            "desk_pair_preview": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_code_hash": string;
                };
                Returns: Json;
            };
            "desk_pair_start": {
                Args: {
                    "p_claim_hash": string;
                    "p_code_hash": string;
                };
                Returns: Json;
            };
            "desk_pin_attempt": {
                Args: {
                    "p_key_hash": string;
                    "p_label": string;
                    "p_user": string;
                };
                Returns: Json;
            };
            "desk_pin_places": {
                Args: {
                    "p_actor": string;
                    "p_label": string;
                };
                Returns: Json;
            };
            "desk_pin_result": {
                Args: {
                    "p_key_hash": string;
                    "p_ok": boolean;
                    "p_unlock": string;
                };
                Returns: Json;
            };
            "desk_session": {
                Args: {
                    "p_key_hash": string;
                    "p_label": string;
                    "p_next_hash": string;
                };
                Returns: Json;
            };
            "desk_visit_close": {
                Args: {
                    "p_key_hash": string;
                    "p_visit": string;
                };
                Returns: boolean;
            };
            "desk_visit_context": {
                Args: {
                    "p_key_hash": string;
                    "p_visit": string;
                };
                Returns: Json;
            };
            "desk_visit_join": {
                Args: {
                    "p_key_hash": string;
                    "p_request_id": string;
                    "p_service_ids": (string)[];
                    "p_staff": string;
                    "p_visit": string;
                };
                Returns: Json;
            };
            "desk_visit_preview": {
                Args: {
                    "p_key_hash": string;
                    "p_service_ids": (string)[];
                    "p_staff": string;
                    "p_visit": string;
                };
                Returns: Json;
            };
            "disablelongtransactions": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "dropgeometrycolumn": {
                Args: {
                    "catalog_name": string;
                    "column_name": string;
                    "schema_name": string;
                    "table_name": string;
                };
                Returns: string;
            } | {
                Args: {
                    "column_name": string;
                    "schema_name": string;
                    "table_name": string;
                };
                Returns: string;
            } | {
                Args: {
                    "column_name": string;
                    "table_name": string;
                };
                Returns: string;
            };
            "dropgeometrytable": {
                Args: {
                    "catalog_name": string;
                    "schema_name": string;
                    "table_name": string;
                };
                Returns: string;
            } | {
                Args: {
                    "schema_name": string;
                    "table_name": string;
                };
                Returns: string;
            } | {
                Args: {
                    "table_name": string;
                };
                Returns: string;
            };
            "enablelongtransactions": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "end_staff_absence_early": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_staff": string;
                    "p_time_off": string;
                };
                Returns: Json;
            };
            "enqueue_booking_notification": {
                Args: {
                    "p_booking_id": string;
                    "p_type": string;
                };
                Returns: string;
            };
            "enqueue_booking_reminders": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "enqueue_day_off_weekly_summaries": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "enqueue_return_reminders": {
                Args: {
                    "p_guest_whatsapp"?: boolean;
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "enqueue_review_reminders": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "enqueue_supply_reminders": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "equals": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "export_shift_lines": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                };
                Returns: Json;
            };
            "extend_gift_certificate": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_certificate_id": string;
                    "p_valid_until": string;
                    "p_version": number;
                };
                Returns: Json;
            };
            "fail_booking_notification_delivery": {
                Args: {
                    "p_delivery_key": string;
                    "p_error_code": string;
                    "p_event_id": string;
                    "p_lease_token": string;
                    "p_outcome": string;
                };
                Returns: undefined;
            };
            "fail_whatsapp_inbox": {
                Args: {
                    "p_code": string;
                    "p_id": string;
                    "p_outcome": string;
                    "p_retry_after"?: number;
                    "p_token": string;
                };
                Returns: undefined;
            };
            "favorite_add": {
                Args: {
                    "p_branch": string;
                    "p_client": string;
                };
                Returns: Json;
            };
            "favorite_branch_ids": {
                Args: {
                    "p_client": string;
                };
                Returns: (string)[];
            };
            "favorite_list": {
                Args: {
                    "p_client": string;
                };
                Returns: Json;
            };
            "favorite_remove": {
                Args: {
                    "p_branch": string;
                    "p_client": string;
                };
                Returns: Json;
            };
            "finalize_due_account_deletions": {
                Args: {
                    "batch_limit"?: number;
                };
                Returns: number;
            };
            "finance_business_timezone": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: string;
            };
            "finance_can_manage_business": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                };
                Returns: boolean;
            };
            "finance_is_platform_admin": {
                Args: {
                    "p_actor_id": string;
                };
                Returns: boolean;
            };
            "find_accounts_by_contact": {
                Args: {
                    "p_email"?: string;
                    "p_phone_digits"?: string;
                };
                Returns: {
                    "email": string;
                    "full_name": string;
                    "id": string;
                    "phone": string;
                }[];
            };
            "finish_booking_notification": {
                Args: {
                    "p_error_code"?: string;
                    "p_event_id": string;
                    "p_lease_token": string;
                    "p_outcome": string;
                    "p_retry_after_seconds"?: number;
                };
                Returns: undefined;
            };
            "finish_cron_execution": {
                Args: {
                    "p_error_code"?: string;
                    "p_http_status": number;
                    "p_id": string;
                    "p_outcome": string;
                };
                Returns: undefined;
            };
            "finish_day_off_notification": {
                Args: {
                    "p_error"?: string;
                    "p_id": string;
                    "p_lease_token": string;
                    "p_outcome": string;
                    "p_sent_user_ids"?: (string)[];
                };
                Returns: string;
            };
            "finish_shift_notification": {
                Args: {
                    "p_error"?: string;
                    "p_id": string;
                    "p_lease_token": string;
                    "p_outcome": string;
                    "p_sent_user_ids"?: (string)[];
                };
                Returns: string;
            };
            "finish_supply_notification": {
                Args: {
                    "p_error"?: string;
                    "p_id": string;
                    "p_lease_token": string;
                    "p_outcome": string;
                    "p_sent_user_ids"?: (string)[];
                };
                Returns: string;
            };
            "forget_client_traces": {
                Args: {
                    "p_contact_days": number;
                    "p_limit"?: number;
                    "p_receipt_days": number;
                };
                Returns: number;
            };
            "forget_old_journals": {
                Args: {
                    "p_days": number;
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "geometry": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "geometry_above": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_below": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_cmp": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "geometry_contained_3d": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_contains": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_contains_3d": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_distance_box": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "geometry_distance_centroid": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "geometry_eq": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_ge": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_gt": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_le": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_left": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_lt": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_overabove": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_overbelow": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_overlaps": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_overlaps_3d": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_overleft": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_overright": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_right": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_same": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_same_3d": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geometry_within": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "geomfromewkt": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "get_api_metrics_stats": {
                Args: {
                    "p_endpoint": string;
                    "p_method"?: string;
                    "p_window_minutes"?: number;
                };
                Returns: Json;
            };
            "get_applicable_visit_package_for_booking": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: string;
            };
            "get_business_finance_stats": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_include_open"?: boolean;
                };
                Returns: Json;
            };
            "get_business_finance_stats_impl_20261109": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_include_open"?: boolean;
                };
                Returns: Json;
            };
            "get_client_visit_count": {
                Args: {
                    "p_branch_id": string;
                    "p_client_id": string;
                    "p_exclude_booking_id": string;
                };
                Returns: number;
            };
            "get_free_slots_any_master_v1": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_day": string;
                    "p_service_ids": (string)[];
                };
                Returns: {
                    "branch_id": string;
                    "end_at": string;
                    "staff_id": string;
                    "start_at": string;
                }[];
            };
            "get_free_slots_complex_day_v1": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_day": string;
                    "p_duration_min": number;
                    "p_per_staff"?: number;
                    "p_staff_id": string;
                    "p_step_min"?: number;
                };
                Returns: {
                    "branch_id": string;
                    "end_at": string;
                    "staff_id": string;
                    "start_at": string;
                }[];
            };
            "get_free_slots_page_v1": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_cursor": Json;
                    "p_day": string;
                    "p_duration_min": number;
                    "p_limit"?: number;
                    "p_service_id": string;
                    "p_service_ids"?: (string)[];
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "get_free_slots_service_day_v2": {
                Args: {
                    "p_biz_id": string;
                    "p_day": string;
                    "p_per_staff"?: number;
                    "p_service_id": string;
                    "p_step_min"?: number;
                };
                Returns: {
                    "branch_id": string;
                    "end_at": string;
                    "staff_id": string;
                    "start_at": string;
                }[];
            } | {
                Args: {
                    "p_biz_id": string;
                    "p_day": string;
                    "p_per_staff": number;
                    "p_service_id": string;
                    "p_staff_id": string;
                    "p_step_min": number;
                };
                Returns: {
                    "branch_id": string;
                    "end_at": string;
                    "staff_id": string;
                    "start_at": string;
                }[];
            };
            "get_my_notification_emails": {
                Args: Record<PropertyKey, never>;
                Returns: {
                    "email": string;
                    "enabled": boolean;
                    "sources": (string)[];
                    "verified": boolean;
                }[];
            };
            "get_public_branch_starts_v1": {
                Args: {
                    "p_audience"?: string;
                    "p_branch_id": string;
                    "p_days": number;
                    "p_from": string;
                    "p_service_ids"?: (string)[];
                    "p_specialty"?: string;
                    "p_staff_id"?: string;
                    "p_stop_at_first"?: boolean;
                };
                Returns: {
                    "day": string;
                    "staff_id": string;
                    "start_at": string;
                }[];
            };
            "get_public_branch_times_v1": {
                Args: {
                    "p_audience"?: string;
                    "p_branch_id": string;
                    "p_days": number;
                    "p_from": string;
                    "p_service_ids"?: (string)[];
                    "p_specialty"?: string;
                    "p_staff_id"?: string;
                    "p_stop_at_first"?: boolean;
                };
                Returns: {
                    "day": string;
                    "start_at": string;
                }[];
            };
            "get_staff_finance_stats": {
                Args: {
                    "p_biz_id": string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_include_open"?: boolean;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "get_staff_finance_stats_impl_20261109": {
                Args: {
                    "p_biz_id": string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_include_open"?: boolean;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "gettransactionid": {
                Args: Record<PropertyKey, never>;
                Returns: unknown;
            };
            "has_branch_admin": {
                Args: {
                    "p_branch_id": string;
                };
                Returns: boolean;
            };
            "has_role": {
                Args: {
                    "p_biz_id"?: string;
                    "p_role_key": string;
                };
                Returns: boolean;
            } | {
                Args: {
                    "p_biz_id": string;
                    "p_role_key": string;
                    "p_user_id": string;
                };
                Returns: boolean;
            };
            "hold_complex_slot": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_services": Json;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "hold_complex_slot_guest": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_client_email"?: string;
                    "p_client_name": string;
                    "p_client_phone": string;
                    "p_services": Json;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "hold_slot": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_service_id": string;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "hold_slot_guest": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_client_email"?: string;
                    "p_client_name": string;
                    "p_client_phone": string;
                    "p_service_id": string;
                    "p_staff_id": string;
                    "p_start": string;
                };
                Returns: string;
            };
            "home_assistant_record_usage": {
                Args: {
                    "p_cost_micro_usd": number;
                };
                Returns: undefined;
            };
            "init_business_sections": {
                Args: {
                    "p_biz": string;
                };
                Returns: undefined;
            };
            "initialize_all_ratings": {
                Args: {
                    "p_days_back"?: number;
                };
                Returns: undefined;
            };
            "is_super_admin": {
                Args: Record<PropertyKey, never>;
                Returns: boolean;
            };
            "issue_billing_invoice": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_cycle": string;
                    "p_kind": string;
                    "p_plan": string;
                    "p_promo": string;
                };
                Returns: Json;
            };
            "issue_return_reminder_token": {
                Args: {
                    "p_booking_id": string;
                    "p_token_hash": string;
                };
                Returns: string;
            };
            "issue_review_request_token": {
                Args: {
                    "p_booking_id": string;
                    "p_token_hash": string;
                };
                Returns: string;
            };
            "keep_day_off_over_rule": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_claim": string;
                };
                Returns: Json;
            };
            "launch_billing": {
                Args: {
                    "p_actor": string;
                };
                Returns: Json;
            };
            "list_gift_certificates": {
                Args: {
                    "p_actor_id": string;
                    "p_before"?: string;
                    "p_before_id"?: string;
                    "p_biz_id": string;
                    "p_finished"?: boolean;
                    "p_limit"?: number;
                    "p_search"?: string;
                };
                Returns: Json;
            };
            "log_api_metric": {
                Args: {
                    "p_biz_id"?: string;
                    "p_duration_ms": number;
                    "p_endpoint": string;
                    "p_error_message"?: string;
                    "p_error_type"?: string;
                    "p_ip_address"?: unknown;
                    "p_metadata"?: Json;
                    "p_method": string;
                    "p_request_size_bytes"?: number;
                    "p_response_size_bytes"?: number;
                    "p_staff_id"?: string;
                    "p_status_code": number;
                    "p_user_agent"?: string;
                    "p_user_id"?: string;
                };
                Returns: string;
            };
            "log_finance_operation": {
                Args: {
                    "p_after_data"?: Json;
                    "p_before_data"?: Json;
                    "p_biz_id": string;
                    "p_error_message"?: string;
                    "p_error_stack"?: string;
                    "p_ip_address"?: unknown;
                    "p_log_level"?: string;
                    "p_message": string;
                    "p_metadata"?: Json;
                    "p_operation_type": string;
                    "p_shift_date"?: string;
                    "p_shift_id"?: string;
                    "p_staff_id": string;
                    "p_user_agent"?: string;
                };
                Returns: string;
            };
            "longtransactionsenabled": {
                Args: Record<PropertyKey, never>;
                Returns: boolean;
            };
            "mark_billing_notification": {
                Args: {
                    "p_channels": (string)[];
                    "p_id": string;
                    "p_sent": boolean;
                };
                Returns: undefined;
            };
            "mark_booking_attendance_command": {
                Args: {
                    "p_actor_id": string;
                    "p_attended": boolean;
                    "p_biz_id": string;
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "members_of_biz": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: {
                    "email": string;
                    "full_name": string;
                    "phone": string;
                    "roles": (string)[];
                    "user_id": string;
                }[];
            };
            "move_booking_by_business": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_booking_id": string;
                    "p_cancel_request_id"?: string;
                    "p_client_reachable"?: boolean;
                    "p_client_told"?: boolean;
                    "p_new_staff": string;
                    "p_new_start": string;
                    "p_reason_code": string;
                    "p_reason_text"?: string;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "move_booking_by_chat_guest": {
                Args: {
                    "p_booking_id": string;
                    "p_new_start": string;
                    "p_phone_hash": string;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "my_role_keys": {
                Args: Record<PropertyKey, never>;
                Returns: (string)[];
            };
            "normalize_booking_phone": {
                Args: {
                    "p_phone": string;
                };
                Returns: string;
            };
            "online_hidden_staff_ids": {
                Args: {
                    "p_biz": string;
                };
                Returns: (string)[];
            };
            "open_branch_closures": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_ids": (string)[];
                };
                Returns: Json;
            };
            "open_staff_shift_safe": {
                Args: {
                    "p_accuracy_m"?: number;
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_expected_start"?: string;
                    "p_lat"?: number;
                    "p_late_minutes"?: number;
                    "p_lon"?: number;
                    "p_opened_at": string;
                    "p_shift_date": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "opt_out_return_reminders_by_token": {
                Args: {
                    "p_scope": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "opt_out_review_requests_by_token": {
                Args: {
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "populate_geometry_columns": {
                Args: {
                    "tbl_oid": unknown;
                    "use_typmod"?: boolean;
                };
                Returns: number;
            } | {
                Args: {
                    "use_typmod"?: boolean;
                };
                Returns: string;
            };
            "postgis_constraint_dims": {
                Args: {
                    "geomcolumn": string;
                    "geomschema": string;
                    "geomtable": string;
                };
                Returns: number;
            };
            "postgis_constraint_srid": {
                Args: {
                    "geomcolumn": string;
                    "geomschema": string;
                    "geomtable": string;
                };
                Returns: number;
            };
            "postgis_constraint_type": {
                Args: {
                    "geomcolumn": string;
                    "geomschema": string;
                    "geomtable": string;
                };
                Returns: string;
            };
            "postgis_extensions_upgrade": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_full_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_geos_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_lib_build_date": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_lib_revision": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_lib_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_libjson_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_liblwgeom_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_libprotobuf_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_libxml_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_proj_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_scripts_build_date": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_scripts_installed": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_scripts_released": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_svn_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_type_name": {
                Args: {
                    "coord_dimension": number;
                    "geomname": string;
                    "use_new_name"?: boolean;
                };
                Returns: string;
            };
            "postgis_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "postgis_wagyu_version": {
                Args: Record<PropertyKey, never>;
                Returns: string;
            };
            "prepare_booking_notification_deliveries": {
                Args: {
                    "p_deliveries": Json;
                    "p_event_id": string;
                    "p_lease_token": string;
                };
                Returns: undefined;
            };
            "prepare_user_lifecycle": {
                Args: {
                    "p_action": string;
                    "p_actor_id": string;
                    "p_reason"?: string;
                    "p_user_id": string;
                };
                Returns: Json;
            };
            "process_whatsapp_inbox": {
                Args: {
                    "p_id": string;
                    "p_receiver": string;
                    "p_token": string;
                };
                Returns: Json;
            };
            "prune_auth_records": {
                Args: {
                    "p_days": number;
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "prune_booking_notifications": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "prune_service_rows": {
                Args: {
                    "p_days": number;
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "prune_whatsapp_inbox": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "public_bookable_business_ids": {
                Args: Record<PropertyKey, never>;
                Returns: (string)[];
            };
            "public_bookable_business_ids_for": {
                Args: {
                    "p_audience": string;
                };
                Returns: (string)[];
            };
            "public_catalog_branches": {
                Args: {
                    "p_audience"?: string;
                    "p_cat"?: string;
                    "p_city"?: string;
                };
                Returns: {
                    "address": string | null;
                    "biz_id": string;
                    "city": string | null;
                    "contact_email": string | null;
                    "contact_phone": string | null;
                    "contact_whatsapp": string | null;
                    "coords": unknown;
                    "created_at": string | null;
                    "directory_links": NonNullable<Json>;
                    "id": string;
                    "inherit_business_contacts": boolean;
                    "is_active": boolean | null;
                    "last_rating_recalculated_at": string | null;
                    "lat": number | null;
                    "lon": number | null;
                    "name": string;
                    "rating_score": number | null;
                    "rating_updated_at": string | null;
                    "review_avg": number | null;
                    "review_count": number;
                    "website_url": string | null;
                }[];
                SetofOptions: {
                    from: "*";
                    to: "branches";
                    isOneToOne: false;
                    isSetofReturn: true;
                };
            };
            "public_catalog_businesses": {
                Args: {
                    "p_audience"?: string;
                    "p_cat"?: string;
                    "p_limit"?: number;
                    "p_offset"?: number;
                    "p_order"?: string;
                    "p_q"?: string;
                    "p_specialty"?: string;
                };
                Returns: Json;
            };
            "public_specialty_counts": {
                Args: {
                    "p_audience"?: string;
                };
                Returns: {
                    "salon_count": number;
                    "slug": string;
                }[];
            };
            "publish_staff_schedule": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_cycle_length"?: number;
                    "p_days": Json;
                    "p_expected_revision": number;
                    "p_from": string;
                    "p_kind": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "purge_expired_holds": {
                Args: Record<PropertyKey, never>;
                Returns: undefined;
            };
            "read_analytics_report_snapshot": {
                Args: {
                    "p_biz_id"?: string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_kind"?: string;
                };
                Returns: Json;
            };
            "read_booking_notification_deliveries": {
                Args: {
                    "p_event_id": string;
                    "p_lease_token": string;
                };
                Returns: Json;
            };
            "read_business_finance_calendar": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: Json;
            };
            "read_business_payouts_summary": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                };
                Returns: Json;
            };
            "read_cron_execution_health": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "read_daily_cash_report": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date": string;
                };
                Returns: Json;
            };
            "read_finance_off_periods": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch"?: string;
                    "p_from": string;
                    "p_staff"?: string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "read_finance_report_snapshot": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_staff_id"?: string;
                };
                Returns: Json;
            };
            "read_gift_certificate": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_certificate_id": string;
                };
                Returns: Json;
            };
            "read_gift_certificate_finance": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                };
                Returns: Json;
            };
            "read_gift_certificate_page": {
                Args: {
                    "p_actor_id"?: string;
                    "p_code": string;
                };
                Returns: Json;
            };
            "read_platform_admin_states": {
                Args: {
                    "p_actor_id": string;
                    "p_target_ids": (string)[];
                };
                Returns: Json;
            };
            "read_promotion_analytics_snapshot": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_default_tz"?: string;
                };
                Returns: Json;
            };
            "read_staff_finance_calendar": {
                Args: {
                    "p_biz_id": string;
                    "p_date"?: string;
                    "p_instant"?: string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "read_staff_finance_history": {
                Args: {
                    "p_biz_id": string;
                    "p_date_from"?: string;
                    "p_date_to"?: string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "read_staff_payouts": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_date_from": string;
                    "p_date_to": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "read_staff_schedule": {
                Args: {
                    "p_biz": string;
                    "p_from": string;
                    "p_staff": string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "read_staff_schedule_draft": {
                Args: {
                    "p_biz": string;
                    "p_day": string;
                    "p_kind": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "read_staff_shift_adjustment_snapshot": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_shift_id": string;
                };
                Returns: Json;
            };
            "read_staff_shift_close_snapshot": {
                Args: {
                    "p_biz_id": string;
                    "p_shift_id": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "read_staff_shift_snapshot": {
                Args: {
                    "p_biz_id": string;
                    "p_shift_date": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "read_staff_work_locations": {
                Args: {
                    "p_biz": string;
                    "p_from": string;
                    "p_to": string;
                };
                Returns: {
                    "branch_id": string;
                    "date_on": string;
                    "staff_id": string;
                }[];
            };
            "read_user_lifecycle": {
                Args: {
                    "p_actor_id": string;
                    "p_command_id": string;
                    "p_user_id": string;
                };
                Returns: boolean;
            };
            "read_visit_package_finance": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_date_from": string;
                    "p_date_to": string;
                };
                Returns: Json;
            };
            "recalculate_business_daily_stats": {
                Args: {
                    "p_date": string;
                    "p_default_tz"?: string;
                };
                Returns: Json;
            };
            "recalculate_business_hourly_load": {
                Args: {
                    "p_date": string;
                    "p_default_tz"?: string;
                };
                Returns: Json;
            };
            "recalculate_ratings_for_date": {
                Args: {
                    "p_date"?: string;
                };
                Returns: undefined;
            };
            "recalculate_ratings_for_date_range": {
                Args: {
                    "p_end_date": string;
                    "p_start_date": string;
                };
                Returns: undefined;
            };
            "receive_whatsapp_inbox": {
                Args: {
                    "p_messages": Json;
                    "p_receiver": string;
                };
                Returns: number;
            };
            "recompute_review_ratings": {
                Args: Record<PropertyKey, never>;
                Returns: number;
            };
            "record_billing_refund": {
                Args: {
                    "p_actor": string;
                    "p_amount_tyiyn": number;
                    "p_payment": string;
                    "p_reason": string;
                    "p_reference": string;
                };
                Returns: Json;
            };
            "record_booking_notification_delivery": {
                Args: {
                    "p_delivery_key": string;
                    "p_event_id": string;
                    "p_lease_token": string;
                    "p_provider_id"?: string;
                };
                Returns: undefined;
            };
            "record_booking_notification_provider_failures": {
                Args: {
                    "p_failures": Json;
                };
                Returns: number;
            };
            "record_staff_payout": {
                Args: {
                    "p_actor_id": string;
                    "p_amount": number;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_kind": string;
                    "p_method": string;
                    "p_paid_at"?: string;
                    "p_reason"?: string;
                    "p_request_id"?: string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "record_whatsapp_code_send": {
                Args: {
                    "p_error_code": string;
                    "p_message_hash": string;
                    "p_phone_tail": string;
                    "p_purpose": string;
                };
                Returns: undefined;
            };
            "record_whatsapp_code_statuses": {
                Args: {
                    "p_statuses": Json;
                };
                Returns: number;
            };
            "record_whatsapp_inbox_reply": {
                Args: {
                    "p_id": string;
                    "p_provider_id": string;
                    "p_token": string;
                };
                Returns: undefined;
            };
            "register_whatsapp_mobile_otp_failure": {
                Args: {
                    "p_attempt_id": string;
                };
                Returns: number;
            };
            "reissue_gift_certificate": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_certificate_id": string;
                    "p_version": number;
                };
                Returns: Json;
            };
            "reject_application_with_policy": {
                Args: {
                    "p_application_id": string;
                    "p_application_kind": string;
                    "p_block_days"?: number;
                    "p_reason"?: string;
                    "p_reviewer_user_id": string;
                };
                Returns: boolean;
            };
            "reject_billing_payment": {
                Args: {
                    "p_actor": string;
                    "p_payment": string;
                    "p_reason": string;
                };
                Returns: Json;
            };
            "release_application_submission_block": {
                Args: {
                    "p_application_id": string;
                    "p_block_id": string;
                    "p_reviewer_user_id": string;
                };
                Returns: boolean;
            };
            "release_auth_phone": {
                Args: {
                    "p_phone_digits": string;
                    "p_user_id": string;
                };
                Returns: number;
            };
            "release_day_off": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_claim": string;
                };
                Returns: Json;
            };
            "release_staff_shift_claims": {
                Args: {
                    "p_claim_token": string;
                    "p_shift_ids": (string)[];
                };
                Returns: undefined;
            };
            "release_unconfirmed_phone": {
                Args: {
                    "p_phone_digits": string;
                };
                Returns: number;
            };
            "release_whatsapp_inbox": {
                Args: {
                    "p_id": string;
                    "p_token": string;
                };
                Returns: undefined;
            };
            "remove_business_administrator": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_user": string;
                };
                Returns: boolean;
            };
            "remove_user_notification_email_source": {
                Args: {
                    "target_source": string;
                    "target_user_id": string;
                };
                Returns: undefined;
            };
            "replace_branch_schedule": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_days": Json;
                };
                Returns: undefined;
            };
            "report_billing_payment": {
                Args: {
                    "p_actor": string;
                    "p_bank_reference": string;
                    "p_biz": string;
                    "p_invoice": string;
                    "p_method": string;
                    "p_paid_on": string;
                    "p_payer_inn": string;
                    "p_payer_name": string;
                    "p_receipt_path": string;
                };
                Returns: Json;
            };
            "request_booking_cancel": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                    "p_reason_code": string;
                    "p_reason_text"?: string;
                };
                Returns: Json;
            };
            "request_staff_time_off": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_comment": string;
                    "p_from": string;
                    "p_staff": string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "reschedule_booking_request": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                    "p_new_start": string;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "reset_desk_pin": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_user": string;
                };
                Returns: boolean;
            };
            "reset_staff_schedule_day": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_day": string;
                    "p_expected_revision": number;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "resolve_staff_day": {
                Args: {
                    "p_date": string;
                    "p_staff_id": string;
                };
                Returns: {
                    "branch_id": string;
                    "breaks": Json;
                    "intervals": Json;
                    "tz": string;
                }[];
            };
            "return_reminder_by_token": {
                Args: {
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "return_reminder_check": {
                Args: {
                    "p_event_id": string;
                    "p_lease_token": string;
                };
                Returns: Json;
            };
            "return_reminder_due": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: Json;
            };
            "return_reminder_stats": {
                Args: {
                    "p_biz": string;
                    "p_days"?: number;
                };
                Returns: Json;
            };
            "return_reminders_account": {
                Args: {
                    "p_client": string;
                };
                Returns: Json;
            };
            "revert_promotion_use": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_booking_id": string;
                    "p_reason": string;
                };
                Returns: Json;
            };
            "revert_visit_package_use": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_reason": string;
                    "p_use_id": string;
                };
                Returns: Json;
            };
            "review_request_by_token": {
                Args: {
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "review_request_skip_reason": {
                Args: {
                    "p_booking_id": string;
                    "p_event_type": string;
                };
                Returns: string;
            };
            "review_request_stats": {
                Args: {
                    "p_biz_id": string;
                    "p_days"?: number;
                };
                Returns: Json;
            };
            "review_request_whatsapp_allowed": {
                Args: {
                    "p_biz_id": string;
                };
                Returns: boolean;
            };
            "role_id": {
                Args: {
                    "p_key": string;
                };
                Returns: string;
            };
            "save_shift_items_atomic": {
                Args: {
                    "p_items": Json;
                    "p_shift_id": string;
                };
                Returns: Json;
            };
            "save_staff_shift_command": {
                Args: {
                    "p_actor_id"?: string;
                    "p_allow_create"?: boolean;
                    "p_biz_id": string;
                    "p_expected_revision"?: number;
                    "p_expected_shift_id"?: string;
                    "p_items": Json;
                    "p_shift_date": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "save_staff_shift_command_internal_v1": {
                Args: {
                    "p_actor_id"?: string;
                    "p_allow_create"?: boolean;
                    "p_biz_id": string;
                    "p_expected_revision"?: number;
                    "p_items": Json;
                    "p_shift_date": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "schedule_actor_can_manage": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: boolean;
            };
            "schedule_bound_to_branch": {
                Args: {
                    "p_biz": string;
                    "p_date": string;
                    "p_day": Json;
                };
                Returns: Json;
            };
            "schedule_conflict_bookings": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_ids": (string)[];
                };
                Returns: Json;
            };
            "schedule_contains_booking": {
                Args: {
                    "p_branch": string;
                    "p_end": string;
                    "p_staff": string;
                    "p_start": string;
                };
                Returns: boolean;
            };
            "schedule_effective_day": {
                Args: {
                    "p_day": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "schedule_planned_day": {
                Args: {
                    "p_day": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "schedule_validate_day": {
                Args: {
                    "p_day": Json;
                };
                Returns: undefined;
            };
            "sell_gift_certificate": {
                Args: {
                    "p_actor_id": string;
                    "p_amount": number;
                    "p_biz_id": string;
                    "p_branch_id": string;
                    "p_giver_name": string;
                    "p_payment_method": string;
                    "p_recipient_name": string;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "sell_visit_package": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_branch_id"?: string;
                    "p_check_price"?: boolean;
                    "p_client_email"?: string;
                    "p_client_id": string;
                    "p_client_phone"?: string;
                    "p_expected_price"?: number;
                    "p_payment_method"?: string;
                    "p_plan_id": string;
                    "p_request_id"?: string;
                };
                Returns: Json;
            };
            "set_billing_buyer": {
                Args: {
                    "p_actor": string;
                    "p_address": string;
                    "p_biz": string;
                    "p_inn": string;
                    "p_legal_name": string;
                };
                Returns: Json;
            };
            "set_billing_cancel_at_period_end": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_cancel": boolean;
                };
                Returns: Json;
            };
            "set_billing_invoice_esf": {
                Args: {
                    "p_actor": string;
                    "p_esf_number": string;
                    "p_invoice": string;
                };
                Returns: Json;
            };
            "set_billing_pending_downgrade": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_plan": string;
                };
                Returns: Json;
            };
            "set_billing_promo": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_code": string;
                };
                Returns: Json;
            };
            "set_booking_cancel_by": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_value": string;
                };
                Returns: string;
            };
            "set_business_administrator": {
                Args: {
                    "p_actor": string;
                    "p_all_branches": boolean;
                    "p_biz": string;
                    "p_branch_ids": (string)[];
                    "p_user": string;
                };
                Returns: undefined;
            };
            "set_business_section": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_on": boolean;
                    "p_section": string;
                };
                Returns: Json;
            };
            "set_day_off_profile": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_mode": string;
                    "p_quota": number;
                    "p_set_mode": boolean;
                    "p_set_quota": boolean;
                    "p_staff_ids": (string)[];
                };
                Returns: Json;
            };
            "set_desk_enabled": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_enabled": boolean;
                };
                Returns: boolean;
            };
            "set_desk_people": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_on": boolean;
                    "p_users": (string)[];
                };
                Returns: number;
            };
            "set_desk_pin": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_label": string;
                    "p_pin_hash": string;
                };
                Returns: boolean;
            };
            "set_my_notification_email_preferences": {
                Args: {
                    "target_emails": (string)[];
                    "target_enabled": boolean;
                };
                Returns: undefined;
            };
            "set_online_staff": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_staff_ids": (string)[];
                };
                Returns: Json;
            };
            "set_platform_admin_role": {
                Args: {
                    "p_actor_id": string;
                    "p_enabled": boolean;
                    "p_target_user_id": string;
                };
                Returns: boolean;
            };
            "set_return_reminders_account": {
                Args: {
                    "p_client": string;
                    "p_enabled": boolean;
                };
                Returns: Json;
            };
            "set_service_group_return_reminder": {
                Args: {
                    "p_biz": string;
                    "p_days": number;
                    "p_mode": string;
                    "p_service": string;
                };
                Returns: Json;
            };
            "set_shift_line_certificate": {
                Args: {
                    "p_actor_id": string;
                    "p_biz_id": string;
                    "p_code": string;
                    "p_expected_revision": number;
                    "p_item_id": string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "show_limit": {
                Args: Record<PropertyKey, never>;
                Returns: number;
            };
            "show_trgm": {
                Args: {
                    "": string;
                };
                Returns: (string)[];
            };
            "st_3dclosestpoint": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_3ddistance": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_3dintersects": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_3dlongestline": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_3dmakebox": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_3dmaxdistance": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_3dshortestline": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_addpoint": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_angle": {
                Args: {
                    "line1": unknown;
                    "line2": unknown;
                };
                Returns: number;
            } | {
                Args: {
                    "pt1": unknown;
                    "pt2": unknown;
                    "pt3": unknown;
                    "pt4"?: unknown;
                };
                Returns: number;
            };
            "st_area": {
                Args: {
                    "geog": unknown;
                    "use_spheroid"?: boolean;
                };
                Returns: number;
            } | {
                Args: {
                    "": string;
                };
                Returns: number;
            };
            "st_asencodedpolyline": {
                Args: {
                    "geom": unknown;
                    "nprecision"?: number;
                };
                Returns: string;
            };
            "st_asewkt": {
                Args: {
                    "": string;
                };
                Returns: string;
            };
            "st_asgeojson": {
                Args: {
                    "geog": unknown;
                    "maxdecimaldigits"?: number;
                    "options"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": unknown;
                    "maxdecimaldigits"?: number;
                    "options"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "geom_column"?: string;
                    "maxdecimaldigits"?: number;
                    "pretty_bool"?: boolean;
                    "r": Record<string, unknown>;
                };
                Returns: string;
            } | {
                Args: {
                    "": string;
                };
                Returns: string;
            };
            "st_asgml": {
                Args: {
                    "geog": unknown;
                    "id"?: string;
                    "maxdecimaldigits"?: number;
                    "nprefix"?: string;
                    "options"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": unknown;
                    "maxdecimaldigits"?: number;
                    "options"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "": string;
                };
                Returns: string;
            } | {
                Args: {
                    "geog": unknown;
                    "id"?: string;
                    "maxdecimaldigits"?: number;
                    "nprefix"?: string;
                    "options"?: number;
                    "version": number;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": unknown;
                    "id"?: string;
                    "maxdecimaldigits"?: number;
                    "nprefix"?: string;
                    "options"?: number;
                    "version": number;
                };
                Returns: string;
            };
            "st_askml": {
                Args: {
                    "geog": unknown;
                    "maxdecimaldigits"?: number;
                    "nprefix"?: string;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": unknown;
                    "maxdecimaldigits"?: number;
                    "nprefix"?: string;
                };
                Returns: string;
            } | {
                Args: {
                    "": string;
                };
                Returns: string;
            };
            "st_aslatlontext": {
                Args: {
                    "geom": unknown;
                    "tmpl"?: string;
                };
                Returns: string;
            };
            "st_asmarc21": {
                Args: {
                    "format"?: string;
                    "geom": unknown;
                };
                Returns: string;
            };
            "st_asmvtgeom": {
                Args: {
                    "bounds": unknown;
                    "buffer"?: number;
                    "clip_geom"?: boolean;
                    "extent"?: number;
                    "geom": unknown;
                };
                Returns: unknown;
            };
            "st_assvg": {
                Args: {
                    "geog": unknown;
                    "maxdecimaldigits"?: number;
                    "rel"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": unknown;
                    "maxdecimaldigits"?: number;
                    "rel"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "": string;
                };
                Returns: string;
            };
            "st_astext": {
                Args: {
                    "": string;
                };
                Returns: string;
            };
            "st_astwkb": {
                Args: {
                    "geom": unknown;
                    "prec"?: number;
                    "prec_m"?: number;
                    "prec_z"?: number;
                    "with_boxes"?: boolean;
                    "with_sizes"?: boolean;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": (unknown)[];
                    "ids": (number)[];
                    "prec"?: number;
                    "prec_m"?: number;
                    "prec_z"?: number;
                    "with_boxes"?: boolean;
                    "with_sizes"?: boolean;
                };
                Returns: string;
            };
            "st_asx3d": {
                Args: {
                    "geom": unknown;
                    "maxdecimaldigits"?: number;
                    "options"?: number;
                };
                Returns: string;
            };
            "st_azimuth": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                };
                Returns: number;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_boundingdiagonal": {
                Args: {
                    "fits"?: boolean;
                    "geom": unknown;
                };
                Returns: unknown;
            };
            "st_buffer": {
                Args: {
                    "geom": unknown;
                    "options"?: string;
                    "radius": number;
                };
                Returns: unknown;
            } | {
                Args: {
                    "geom": unknown;
                    "quadsegs": number;
                    "radius": number;
                };
                Returns: unknown;
            };
            "st_centroid": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_clipbybox2d": {
                Args: {
                    "box": unknown;
                    "geom": unknown;
                };
                Returns: unknown;
            };
            "st_closestpoint": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_collect": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_concavehull": {
                Args: {
                    "param_allow_holes"?: boolean;
                    "param_geom": unknown;
                    "param_pctconvex": number;
                };
                Returns: unknown;
            };
            "st_contains": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_containsproperly": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_coorddim": {
                Args: {
                    "geometry": unknown;
                };
                Returns: number;
            };
            "st_coveredby": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                };
                Returns: boolean;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_covers": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                };
                Returns: boolean;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_crosses": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_curvetoline": {
                Args: {
                    "flags"?: number;
                    "geom": unknown;
                    "tol"?: number;
                    "toltype"?: number;
                };
                Returns: unknown;
            };
            "st_delaunaytriangles": {
                Args: {
                    "flags"?: number;
                    "g1": unknown;
                    "tolerance"?: number;
                };
                Returns: unknown;
            };
            "st_difference": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                    "gridsize"?: number;
                };
                Returns: unknown;
            };
            "st_disjoint": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_distance": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                    "use_spheroid"?: boolean;
                };
                Returns: number;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_distancesphere": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                    "radius": number;
                };
                Returns: number;
            };
            "st_distancespheroid": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_dwithin": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                    "tolerance": number;
                    "use_spheroid"?: boolean;
                };
                Returns: boolean;
            };
            "st_equals": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_expand": {
                Args: {
                    "box": unknown;
                    "dx": number;
                    "dy": number;
                };
                Returns: unknown;
            } | {
                Args: {
                    "box": unknown;
                    "dx": number;
                    "dy": number;
                    "dz"?: number;
                };
                Returns: unknown;
            } | {
                Args: {
                    "dm"?: number;
                    "dx": number;
                    "dy": number;
                    "dz"?: number;
                    "geom": unknown;
                };
                Returns: unknown;
            };
            "st_force3d": {
                Args: {
                    "geom": unknown;
                    "zvalue"?: number;
                };
                Returns: unknown;
            };
            "st_force3dm": {
                Args: {
                    "geom": unknown;
                    "mvalue"?: number;
                };
                Returns: unknown;
            };
            "st_force3dz": {
                Args: {
                    "geom": unknown;
                    "zvalue"?: number;
                };
                Returns: unknown;
            };
            "st_force4d": {
                Args: {
                    "geom": unknown;
                    "mvalue"?: number;
                    "zvalue"?: number;
                };
                Returns: unknown;
            };
            "st_generatepoints": {
                Args: {
                    "area": unknown;
                    "npoints": number;
                };
                Returns: unknown;
            } | {
                Args: {
                    "area": unknown;
                    "npoints": number;
                    "seed": number;
                };
                Returns: unknown;
            };
            "st_geogfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geographyfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geohash": {
                Args: {
                    "geog": unknown;
                    "maxchars"?: number;
                };
                Returns: string;
            } | {
                Args: {
                    "geom": unknown;
                    "maxchars"?: number;
                };
                Returns: string;
            };
            "st_geomcollfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geometricmedian": {
                Args: {
                    "fail_if_not_converged"?: boolean;
                    "g": unknown;
                    "max_iter"?: number;
                    "tolerance"?: number;
                };
                Returns: unknown;
            };
            "st_geometryfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geomfromewkt": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geomfromgeojson": {
                Args: {
                    "": Json;
                };
                Returns: unknown;
            } | {
                Args: {
                    "": Json;
                };
                Returns: unknown;
            } | {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geomfromgml": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geomfromkml": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_geomfrommarc21": {
                Args: {
                    "marc21xml": string;
                };
                Returns: unknown;
            };
            "st_geomfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_gmltosql": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_hasarc": {
                Args: {
                    "geometry": unknown;
                };
                Returns: boolean;
            };
            "st_hausdorffdistance": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_hexagon": {
                Args: {
                    "cell_i": number;
                    "cell_j": number;
                    "origin"?: unknown;
                    "size": number;
                };
                Returns: unknown;
            };
            "st_hexagongrid": {
                Args: {
                    "bounds": unknown;
                    "size": number;
                };
                Returns: Record<string, unknown>[];
            };
            "st_interpolatepoint": {
                Args: {
                    "line": unknown;
                    "point": unknown;
                };
                Returns: number;
            };
            "st_intersection": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                    "gridsize"?: number;
                };
                Returns: unknown;
            };
            "st_intersects": {
                Args: {
                    "geog1": unknown;
                    "geog2": unknown;
                };
                Returns: boolean;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_isvaliddetail": {
                Args: {
                    "flags"?: number;
                    "geom": unknown;
                };
                Returns: Database["public"]['CompositeTypes']["valid_detail"];
                SetofOptions: {
                    from: "*";
                    to: "valid_detail";
                    isOneToOne: true;
                    isSetofReturn: false;
                };
            };
            "st_length": {
                Args: {
                    "geog": unknown;
                    "use_spheroid"?: boolean;
                };
                Returns: number;
            } | {
                Args: {
                    "": string;
                };
                Returns: number;
            };
            "st_letters": {
                Args: {
                    "font"?: Json;
                    "letters": string;
                };
                Returns: unknown;
            };
            "st_linecrossingdirection": {
                Args: {
                    "line1": unknown;
                    "line2": unknown;
                };
                Returns: number;
            };
            "st_linefromencodedpolyline": {
                Args: {
                    "nprecision"?: number;
                    "txtin": string;
                };
                Returns: unknown;
            };
            "st_linefromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_linelocatepoint": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_linetocurve": {
                Args: {
                    "geometry": unknown;
                };
                Returns: unknown;
            };
            "st_locatealong": {
                Args: {
                    "geometry": unknown;
                    "leftrightoffset"?: number;
                    "measure": number;
                };
                Returns: unknown;
            };
            "st_locatebetween": {
                Args: {
                    "frommeasure": number;
                    "geometry": unknown;
                    "leftrightoffset"?: number;
                    "tomeasure": number;
                };
                Returns: unknown;
            };
            "st_locatebetweenelevations": {
                Args: {
                    "fromelevation": number;
                    "geometry": unknown;
                    "toelevation": number;
                };
                Returns: unknown;
            };
            "st_longestline": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_makebox2d": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_makeline": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_makevalid": {
                Args: {
                    "geom": unknown;
                    "params": string;
                };
                Returns: unknown;
            };
            "st_maxdistance": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: number;
            };
            "st_minimumboundingcircle": {
                Args: {
                    "inputgeom": unknown;
                    "segs_per_quarter"?: number;
                };
                Returns: unknown;
            };
            "st_mlinefromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_mpointfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_mpolyfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_multilinestringfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_multipointfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_multipolygonfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_node": {
                Args: {
                    "g": unknown;
                };
                Returns: unknown;
            };
            "st_normalize": {
                Args: {
                    "geom": unknown;
                };
                Returns: unknown;
            };
            "st_offsetcurve": {
                Args: {
                    "distance": number;
                    "line": unknown;
                    "params"?: string;
                };
                Returns: unknown;
            };
            "st_orderingequals": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_overlaps": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_perimeter": {
                Args: {
                    "geog": unknown;
                    "use_spheroid"?: boolean;
                };
                Returns: number;
            };
            "st_pointfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_pointm": {
                Args: {
                    "mcoordinate": number;
                    "srid"?: number;
                    "xcoordinate": number;
                    "ycoordinate": number;
                };
                Returns: unknown;
            };
            "st_pointz": {
                Args: {
                    "srid"?: number;
                    "xcoordinate": number;
                    "ycoordinate": number;
                    "zcoordinate": number;
                };
                Returns: unknown;
            };
            "st_pointzm": {
                Args: {
                    "mcoordinate": number;
                    "srid"?: number;
                    "xcoordinate": number;
                    "ycoordinate": number;
                    "zcoordinate": number;
                };
                Returns: unknown;
            };
            "st_polyfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_polygonfromtext": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_project": {
                Args: {
                    "azimuth": number;
                    "distance": number;
                    "geog": unknown;
                };
                Returns: unknown;
            };
            "st_quantizecoordinates": {
                Args: {
                    "g": unknown;
                    "prec_m"?: number;
                    "prec_x": number;
                    "prec_y"?: number;
                    "prec_z"?: number;
                };
                Returns: unknown;
            };
            "st_reduceprecision": {
                Args: {
                    "geom": unknown;
                    "gridsize": number;
                };
                Returns: unknown;
            };
            "st_relate": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: string;
            };
            "st_removerepeatedpoints": {
                Args: {
                    "geom": unknown;
                    "tolerance"?: number;
                };
                Returns: unknown;
            };
            "st_segmentize": {
                Args: {
                    "geog": unknown;
                    "max_segment_length": number;
                };
                Returns: unknown;
            };
            "st_setsrid": {
                Args: {
                    "geog": unknown;
                    "srid": number;
                };
                Returns: unknown;
            } | {
                Args: {
                    "geom": unknown;
                    "srid": number;
                };
                Returns: unknown;
            };
            "st_sharedpaths": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_shortestline": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_simplifypolygonhull": {
                Args: {
                    "geom": unknown;
                    "is_outer"?: boolean;
                    "vertex_fraction": number;
                };
                Returns: unknown;
            };
            "st_split": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_square": {
                Args: {
                    "cell_i": number;
                    "cell_j": number;
                    "origin"?: unknown;
                    "size": number;
                };
                Returns: unknown;
            };
            "st_squaregrid": {
                Args: {
                    "bounds": unknown;
                    "size": number;
                };
                Returns: Record<string, unknown>[];
            };
            "st_srid": {
                Args: {
                    "geog": unknown;
                };
                Returns: number;
            } | {
                Args: {
                    "geom": unknown;
                };
                Returns: number;
            };
            "st_subdivide": {
                Args: {
                    "geom": unknown;
                    "gridsize"?: number;
                    "maxvertices"?: number;
                };
                Returns: unknown[];
            };
            "st_swapordinates": {
                Args: {
                    "geom": unknown;
                    "ords": unknown;
                };
                Returns: unknown;
            };
            "st_symdifference": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                    "gridsize"?: number;
                };
                Returns: unknown;
            };
            "st_symmetricdifference": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            };
            "st_tileenvelope": {
                Args: {
                    "bounds"?: unknown;
                    "margin"?: number;
                    "x": number;
                    "y": number;
                    "zoom": number;
                };
                Returns: unknown;
            };
            "st_touches": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_transform": {
                Args: {
                    "from_proj": string;
                    "geom": unknown;
                    "to_proj": string;
                };
                Returns: unknown;
            } | {
                Args: {
                    "from_proj": string;
                    "geom": unknown;
                    "to_srid": number;
                };
                Returns: unknown;
            } | {
                Args: {
                    "geom": unknown;
                    "to_proj": string;
                };
                Returns: unknown;
            };
            "st_triangulatepolygon": {
                Args: {
                    "g1": unknown;
                };
                Returns: unknown;
            };
            "st_union": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: unknown;
            } | {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                    "gridsize": number;
                };
                Returns: unknown;
            };
            "st_voronoilines": {
                Args: {
                    "extend_to"?: unknown;
                    "g1": unknown;
                    "tolerance"?: number;
                };
                Returns: unknown;
            };
            "st_voronoipolygons": {
                Args: {
                    "extend_to"?: unknown;
                    "g1": unknown;
                    "tolerance"?: number;
                };
                Returns: unknown;
            };
            "st_within": {
                Args: {
                    "geom1": unknown;
                    "geom2": unknown;
                };
                Returns: boolean;
            };
            "st_wkbtosql": {
                Args: {
                    "wkb": string;
                };
                Returns: unknown;
            };
            "st_wkttosql": {
                Args: {
                    "": string;
                };
                Returns: unknown;
            };
            "st_wrapx": {
                Args: {
                    "geom": unknown;
                    "move": number;
                    "wrap": number;
                };
                Returns: unknown;
            };
            "staff_day_ahead": {
                Args: {
                    "p_staff": string;
                };
                Returns: Json;
            };
            "staff_elsewhere_times": {
                Args: {
                    "p_biz_id": string;
                    "p_from": string;
                    "p_to": string;
                };
                Returns: Json;
            };
            "staff_invitation_link": {
                Args: {
                    "p_actor": string;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "staff_private_fields": {
                Args: {
                    "p_staff_id": string;
                };
                Returns: {
                    "avatar_url": string;
                    "biz_id": string;
                    "branch_id": string;
                    "email": string;
                    "full_name": string;
                    "hourly_rate": number;
                    "id": string;
                    "is_active": boolean;
                    "percent_master": number;
                    "percent_salon": number;
                    "phone": string;
                    "rating_score": number;
                    "user_id": string;
                }[];
            };
            "staff_ranking_badges": {
                Args: {
                    "p_staff_ids": (string)[];
                };
                Returns: {
                    "city": string;
                    "period_kind": string;
                    "period_start": string;
                    "place": number;
                    "specialty": string;
                    "staff_id": string;
                }[];
            };
            "staff_write_allowed": {
                Args: {
                    "p_biz_id": string;
                    "p_branch_id": string;
                };
                Returns: boolean;
            };
            "start_cron_execution": {
                Args: {
                    "p_id": string;
                    "p_job": string;
                };
                Returns: string;
            };
            "submit_review_by_token": {
                Args: {
                    "p_comment"?: string;
                    "p_rating": number;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "super_admin_user_ids": {
                Args: Record<PropertyKey, never>;
                Returns: (string)[];
            };
            "supply_add_item": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_name": string;
                    "p_note"?: string;
                    "p_qty"?: string;
                    "p_staff"?: string;
                    "p_urgency"?: string;
                };
                Returns: Json;
            };
            "supply_also_need": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_item": string;
                    "p_staff"?: string;
                    "p_urgency"?: string;
                };
                Returns: Json;
            };
            "supply_board": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch"?: string;
                    "p_staff"?: string;
                };
                Returns: Json;
            };
            "supply_edit_item": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_item": string;
                    "p_name"?: string;
                    "p_note"?: string;
                    "p_qty"?: string;
                    "p_set_note"?: boolean;
                    "p_set_qty"?: boolean;
                    "p_staff"?: string;
                    "p_urgency"?: string;
                };
                Returns: Json;
            };
            "supply_finish": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_next_date"?: string;
                    "p_round"?: string;
                    "p_total_amount"?: number;
                };
                Returns: Json;
            };
            "supply_history": {
                Args: {
                    "p_actor": string;
                    "p_before"?: string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_limit"?: number;
                };
                Returns: Json;
            };
            "supply_round_detail": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_round": string;
                };
                Returns: Json;
            };
            "supply_set_status": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_client_op": string;
                    "p_item": string;
                    "p_staff"?: string;
                    "p_status": string;
                };
                Returns: Json;
            };
            "supply_start": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_round"?: string;
                };
                Returns: Json;
            };
            "supply_stop": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_round"?: string;
                };
                Returns: Json;
            };
            "supply_suggest": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_query"?: string;
                    "p_staff"?: string;
                };
                Returns: Json;
            };
            "supply_update_round": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_note"?: string;
                    "p_planned_date"?: string;
                    "p_round"?: string;
                    "p_set_date"?: boolean;
                    "p_set_note"?: boolean;
                };
                Returns: Json;
            };
            "sync_user_notification_email": {
                Args: {
                    "target_email": string;
                    "target_provider_subject"?: string;
                    "target_source": string;
                    "target_user_id": string;
                };
                Returns: undefined;
            };
            "telegram_assistant_receive": {
                Args: {
                    "p_message": Json;
                };
                Returns: Json;
            };
            "telegram_assistant_share_contact": {
                Args: {
                    "p_contact": Json;
                    "p_message": string;
                    "p_phone_hash": string;
                };
                Returns: Json;
            };
            "transfer_staff_home": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_expected_branch": string;
                    "p_staff": string;
                    "p_target": string;
                };
                Returns: Json;
            };
            "transition_telegram_profile_link": {
                Args: {
                    "p_action": string;
                    "p_hash": string;
                    "p_name"?: string;
                    "p_owner"?: string;
                    "p_telegram"?: number;
                    "p_username"?: string;
                };
                Returns: Json;
            };
            "transition_telegram_web_login": {
                Args: {
                    "p_action": string;
                    "p_browser"?: string;
                    "p_hash": string;
                    "p_name"?: string;
                    "p_telegram"?: number;
                };
                Returns: Json;
            };
            "unlink_auth_identity": {
                Args: {
                    "target_provider": string;
                    "target_user_id": string;
                };
                Returns: number;
            };
            "unlockrows": {
                Args: {
                    "": string;
                };
                Returns: number;
            };
            "update_all_aggregated_ratings": {
                Args: Record<PropertyKey, never>;
                Returns: undefined;
            };
            "update_billing_plan": {
                Args: {
                    "p_actor": string;
                    "p_code": string;
                    "p_patch": Json;
                };
                Returns: Json;
            };
            "update_billing_settings": {
                Args: {
                    "p_actor": string;
                    "p_patch": Json;
                };
                Returns: Json;
            };
            "update_booking_status_no_check": {
                Args: {
                    "p_booking_id": string;
                    "p_new_status": Database["public"]['Enums']["booking_status"];
                };
                Returns: undefined;
            };
            "update_booking_status_with_promotion": {
                Args: {
                    "p_booking_id": string;
                    "p_new_status": Database["public"]['Enums']["booking_status"];
                };
                Returns: Json;
            };
            "update_day_off_settings": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_default_mode": string;
                    "p_default_quota": number;
                    "p_enabled": boolean;
                };
                Returns: Json;
            };
            "update_return_reminder_settings": {
                Args: {
                    "p_biz": string;
                    "p_default_days"?: number;
                    "p_enabled"?: boolean;
                    "p_set_default"?: boolean;
                };
                Returns: Json;
            };
            "update_service_group": {
                Args: {
                    "p_active": boolean;
                    "p_audience"?: string;
                    "p_biz_id": string;
                    "p_branch_ids": (string)[];
                    "p_duration_min": number;
                    "p_name_en": string;
                    "p_name_ky": string;
                    "p_name_ru": string;
                    "p_price_from": number;
                    "p_price_to": number;
                    "p_service_id": string;
                    "p_specialty"?: string;
                };
                Returns: Json;
            };
            "update_shift_aggregates": {
                Args: {
                    "p_biz_id": string;
                    "p_guaranteed_amount"?: number;
                    "p_late_minutes": number;
                    "p_master_share": number;
                    "p_salon_share": number;
                    "p_shift_date": string;
                    "p_staff_id": string;
                    "p_topup_amount"?: number;
                    "p_total_amount": number;
                };
                Returns: undefined;
            };
            "update_supply_settings": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_notify_out"?: boolean;
                    "p_notify_reminders"?: boolean;
                    "p_staff_can_add"?: boolean;
                };
                Returns: Json;
            };
            "updategeometrysrid": {
                Args: {
                    "catalogn_name": string;
                    "column_name": string;
                    "new_srid_in": number;
                    "schema_name": string;
                    "table_name": string;
                };
                Returns: string;
            };
            "user_lifecycle_access_allowed": {
                Args: Record<PropertyKey, never>;
                Returns: boolean;
            };
            "viewer_account": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "viewer_home": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "visit_can_be_reviewed": {
                Args: {
                    "p_booking_id": string;
                };
                Returns: boolean;
            };
            "visit_claim": {
                Args: {
                    "p_hash": string;
                    "p_user": string;
                };
                Returns: Json;
            };
            "visit_claim_issue": {
                Args: {
                    "p_actor": string;
                    "p_entry_id": string;
                    "p_hash": string;
                };
                Returns: string;
            };
            "visit_claim_state": {
                Args: {
                    "p_hash": string;
                    "p_user": string;
                };
                Returns: Json;
            };
            "void_billing_invoice": {
                Args: {
                    "p_actor": string;
                    "p_invoice": string;
                    "p_reason": string;
                };
                Returns: Json;
            };
            "walk_in_call_next": {
                Args: {
                    "p_actor": string;
                    "p_as": string;
                    "p_expected"?: string;
                    "p_finish"?: string;
                    "p_staff_id": string;
                };
                Returns: Json;
            };
            "walk_in_client_entries": {
                Args: {
                    "p_client": string;
                };
                Returns: Json;
            };
            "walk_in_client_here": {
                Args: {
                    "p_client": string;
                    "p_entry_id": string;
                };
                Returns: Json;
            };
            "walk_in_close_staff_day": {
                Args: {
                    "p_actor": string;
                    "p_as": string;
                    "p_reason": string;
                    "p_staff_id": string;
                };
                Returns: number;
            };
            "walk_in_command": {
                Args: {
                    "p_action": string;
                    "p_actor": string;
                    "p_as": string;
                    "p_entry_id": string;
                };
                Returns: Json;
            };
            "walk_in_command_recorded": {
                Args: {
                    "p_action": string;
                    "p_actor": string;
                    "p_as": string;
                    "p_entry_id": string;
                    "p_reason_code"?: string;
                    "p_reason_text"?: string;
                };
                Returns: Json;
            };
            "walk_in_expire_due": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "walk_in_join": {
                Args: {
                    "p_actor": string;
                    "p_origin": string;
                    "p_payload": Json;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "walk_in_masters_today": {
                Args: {
                    "p_biz": string;
                };
                Returns: {
                    "branch_id": string;
                    "masters": number;
                }[];
            };
            "walk_in_preview": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_origin": string;
                    "p_service_ids": (string)[];
                    "p_staff": string;
                };
                Returns: Json;
            };
            "walk_in_queue_skip_reason": {
                Args: {
                    "p_event_id": string;
                };
                Returns: string;
            };
            "walk_in_staff_queue": {
                Args: {
                    "p_actor": string;
                    "p_as": string;
                    "p_biz": string;
                    "p_branch": string;
                    "p_staff": string;
                };
                Returns: Json;
            };
            "walk_in_take": {
                Args: {
                    "p_actor": string;
                    "p_confirmed"?: boolean;
                    "p_payload": Json;
                    "p_request_id": string;
                };
                Returns: Json;
            };
            "weekly_digest_claim": {
                Args: {
                    "p_lease_seconds"?: number;
                    "p_limit"?: number;
                    "p_now"?: string;
                };
                Returns: {
                    "advice": string;
                    "attempts": number;
                    "biz_id": string;
                    "id": string;
                    "lease_token": string;
                    "owner_id": string;
                    "tz": string;
                    "week_start": string;
                }[];
            };
            "weekly_digest_claim_deliveries": {
                Args: {
                    "p_id"?: string;
                    "p_lease_seconds"?: number;
                    "p_limit"?: number;
                };
                Returns: {
                    "attempts": number;
                    "biz_id": string;
                    "id": string;
                    "lease_token": string;
                    "unsubscribe_token": string;
                    "week_start": string;
                }[];
            };
            "weekly_digest_finish_delivery": {
                Args: {
                    "p_channels"?: (string)[];
                    "p_error"?: string;
                    "p_id": string;
                    "p_lease": string;
                    "p_outcome": string;
                };
                Returns: string;
            };
            "weekly_digest_forget_client": {
                Args: {
                    "p_user": string;
                };
                Returns: number;
            };
            "weekly_digest_latest": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                };
                Returns: Json;
            };
            "weekly_digest_month_stats": {
                Args: {
                    "p_now"?: string;
                };
                Returns: Json;
            };
            "weekly_digest_release": {
                Args: {
                    "p_error": string;
                    "p_id": string;
                    "p_lease": string;
                };
                Returns: string;
            };
            "weekly_digest_reserve_advice": {
                Args: {
                    "p_id": string;
                    "p_lease": string;
                };
                Returns: boolean;
            };
            "weekly_digest_retention": {
                Args: {
                    "p_lapsed_days"?: number;
                };
                Returns: number;
            };
            "weekly_digest_save": {
                Args: {
                    "p_advice": string;
                    "p_data": Json;
                    "p_id": string;
                    "p_lease": string;
                    "p_skip": boolean;
                    "p_unsubscribe_token": string;
                };
                Returns: string;
            };
            "weekly_digest_set_channels": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_email"?: boolean;
                    "p_push"?: boolean;
                };
                Returns: Json;
            };
            "weekly_digest_settle_advice": {
                Args: {
                    "p_advice"?: string;
                    "p_cache_read_tokens": number;
                    "p_cache_write_tokens": number;
                    "p_cost_micro_usd": number;
                    "p_error"?: string;
                    "p_id": string;
                    "p_input_tokens": number;
                    "p_model": string;
                    "p_output_tokens": number;
                    "p_status": string;
                };
                Returns: boolean;
            };
            "weekly_digest_unsubscribe": {
                Args: {
                    "p_apply": boolean;
                    "p_token_hash": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_begin_reply": {
                Args: {
                    "p_id": string;
                    "p_replies": Json;
                    "p_token": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_cancel_draft": {
                Args: {
                    "p_id": string;
                    "p_phone_hash": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_cancel_open_drafts": {
                Args: {
                    "p_biz"?: string;
                    "p_phone_hash": string;
                };
                Returns: number;
            };
            "whatsapp_assistant_choose_salons": {
                Args: {
                    "p_channel"?: string;
                    "p_client": string;
                    "p_exclude": string;
                    "p_phone_hash": string;
                    "p_query": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_claim": {
                Args: {
                    "p_channel"?: string;
                    "p_limit"?: number;
                };
                Returns: {
                    "attempts": number;
                    "button_id": string;
                    "id": string;
                    "kind": string;
                    "lease_token": string;
                    "message_text": string;
                    "phone_hash": string;
                    "profile_name": string;
                    "provider_timestamp": string;
                    "replies": Json;
                    "sender": string;
                }[];
            };
            "whatsapp_assistant_claim_draft": {
                Args: {
                    "p_id": string;
                    "p_phone_hash": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_create_draft": {
                Args: {
                    "p_biz": string;
                    "p_channel"?: string;
                    "p_client": string;
                    "p_contact": Json;
                    "p_payload": Json;
                    "p_phone_hash": string;
                    "p_summary": Json;
                };
                Returns: Json;
            };
            "whatsapp_assistant_finish": {
                Args: {
                    "p_id": string;
                    "p_outcome": string;
                    "p_retry_after"?: number;
                    "p_status": string;
                    "p_token": string;
                };
                Returns: undefined;
            };
            "whatsapp_assistant_finish_draft": {
                Args: {
                    "p_booking_id": string;
                    "p_id": string;
                    "p_phone_hash": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_forget": {
                Args: {
                    "p_phone_hashes": (string)[];
                };
                Returns: number;
            };
            "whatsapp_assistant_receive": {
                Args: {
                    "p_messages": Json;
                };
                Returns: Json;
            };
            "whatsapp_assistant_reserve_message": {
                Args: {
                    "p_biz": string;
                    "p_channel"?: string;
                    "p_phone_hash": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_salon": {
                Args: {
                    "p_biz": string;
                    "p_channel"?: string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_salon_by_code": {
                Args: {
                    "p_channel"?: string;
                    "p_code": string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_set_enabled": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_channel"?: string;
                    "p_enabled": boolean;
                };
                Returns: Json;
            };
            "whatsapp_assistant_settings": {
                Args: {
                    "p_actor": string;
                    "p_biz": string;
                    "p_channel"?: string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_status": {
                Args: {
                    "p_biz": string;
                    "p_channel"?: string;
                };
                Returns: Json;
            };
            "whatsapp_assistant_sweep": {
                Args: {
                    "p_limit"?: number;
                };
                Returns: number;
            };
            "whatsapp_inbox_backlog_health": {
                Args: Record<PropertyKey, never>;
                Returns: Json;
            };
            "withdraw_booking_cancel_request": {
                Args: {
                    "p_actor_id": string;
                    "p_booking_id": string;
                };
                Returns: Json;
            };
        };
        Enums: {
            "booking_status": "hold" | "confirmed" | "paid" | "cancelled" | "no_show";
            "promotion_type": "free_after_n_visits" | "referral_free" | "referral_discount_50" | "birthday_discount" | "first_visit_discount";
            "visit_package_discount_type": "percent" | "fixed_price";
        };
        CompositeTypes: {
            "geometry_dump": {
                "path": (number)[] | null;
                "geom": unknown;
            };
            "valid_detail": {
                "valid": boolean | null;
                "reason": string | null;
                "location": unknown;
            };
        };
    };
};
type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;
type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];
export type Tables<DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"]) | {
    schema: keyof DatabaseWithoutInternals;
}, TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"]) : never = never> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] & DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
    Row: infer R;
} ? R : never : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"]) ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
    Row: infer R;
} ? R : never : never;
export type TablesInsert<DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | {
    schema: keyof DatabaseWithoutInternals;
}, TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] : never = never> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Insert: infer I;
} ? I : never : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
    Insert: infer I;
} ? I : never : never;
export type TablesUpdate<DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] | {
    schema: keyof DatabaseWithoutInternals;
}, TableName extends DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] : never = never> = DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Update: infer U;
} ? U : never : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"] ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
    Update: infer U;
} ? U : never : never;
export type Enums<DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] | {
    schema: keyof DatabaseWithoutInternals;
}, EnumName extends DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"] : never = never> = DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName] : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"] ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions] : never;
export type CompositeTypes<PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"] | {
    schema: keyof DatabaseWithoutInternals;
}, CompositeTypeName extends PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"] : never = never> = PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
} ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName] : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"] ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions] : never;
export const Constants = {
    "public": {
        Enums: {
            "booking_status": ["hold", "confirmed", "paid", "cancelled", "no_show"], "promotion_type": ["free_after_n_visits", "referral_free", "referral_discount_50", "birthday_discount", "first_visit_discount"], "visit_package_discount_type": ["percent", "fixed_price"]
        }
    }
} as const;
