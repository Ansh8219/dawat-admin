import { apiRequest } from "./client";
import type {
  PartnerCashReceipt,
  PartnerDetail,
  PartnerDocuments,
  PartnerListData,
  PartnerListParams,
  PartnerRejectField,
  PartnerReviewPayload,
  PartnerReviewResult,
  PartnerStatus,
  PartnerWallet,
} from "./types";

export const PARTNER_REJECT_FIELDS: { value: PartnerRejectField; label: string; group: string }[] =
  [
    { value: "full_name", label: "Full name", group: "Profile" },
    { value: "email", label: "Email", group: "Profile" },
    { value: "date_of_birth", label: "Date of birth", group: "Profile" },
    { value: "gender", label: "Gender", group: "Profile" },
    { value: "profile_picture", label: "Profile picture", group: "Profile" },
    { value: "aadhaar_front", label: "Aadhaar front", group: "Documents" },
    { value: "aadhaar_back", label: "Aadhaar back", group: "Documents" },
    { value: "pan_number", label: "PAN number", group: "Documents" },
    { value: "pan_card", label: "PAN card photo", group: "Documents" },
    { value: "house_flat", label: "House / flat", group: "Address" },
    { value: "street", label: "Street", group: "Address" },
    { value: "city", label: "City", group: "Address" },
    { value: "state", label: "State", group: "Address" },
    { value: "pincode", label: "Pincode", group: "Address" },
    { value: "licence_number", label: "Licence number", group: "Licence" },
    { value: "licence_front", label: "Licence front", group: "Licence" },
    { value: "licence_back", label: "Licence back", group: "Licence" },
    { value: "vehicle_type", label: "Vehicle type", group: "Vehicle" },
    { value: "vehicle_model", label: "Vehicle model", group: "Vehicle" },
    { value: "vehicle_number", label: "Vehicle number", group: "Vehicle" },
    { value: "color", label: "Color", group: "Vehicle" },
    { value: "insurance_expiry_date", label: "Insurance expiry", group: "Vehicle" },
    { value: "rc_front", label: "RC front", group: "Vehicle" },
    { value: "rc_back", label: "RC back", group: "Vehicle" },
    { value: "insurance_image", label: "Insurance image", group: "Vehicle" },
    { value: "account_holder_name", label: "Account holder", group: "Bank" },
    { value: "account_number", label: "Account number", group: "Bank" },
    { value: "ifsc_code", label: "IFSC code", group: "Bank" },
    { value: "upi_id", label: "UPI ID", group: "Bank" },
  ];

export function listPartners(accessToken: string, params: PartnerListParams = {}) {
  const qs = new URLSearchParams();
  if (params.status) qs.set("status", params.status);
  if (params.page != null) qs.set("page", String(params.page));
  if (params.page_size != null) qs.set("page_size", String(params.page_size));
  const query = qs.toString();
  return apiRequest<PartnerListData>(`/api/admin/partners/${query ? `?${query}` : ""}`, {
    method: "GET",
    accessToken,
  });
}

const EMPTY_DOCUMENTS: PartnerDocuments = {
  aadhaar_front_url: null,
  aadhaar_back_url: null,
  pan_card_url: null,
  licence_front_url: null,
  licence_back_url: null,
  rc_front_url: null,
  rc_back_url: null,
  insurance_image_url: null,
};

/** API sections are often null on incomplete applications. Fill them so the UI can read fields safely. */
export function normalizePartner(partner: PartnerDetail): PartnerDetail {
  return {
    ...partner,
    user: partner.user ?? {
      country_code: "",
      phone_number: "",
      email: "",
      role: "",
    },
    profile: partner.profile
      ? { ...partner.profile, pan_number: partner.profile.pan_number ?? null }
      : {
          full_name: "",
          date_of_birth: null,
          gender: null,
          profile_picture_url: null,
          pan_number: null,
        },
    documents: partner.documents
      ? { ...partner.documents, pan_card_url: partner.documents.pan_card_url ?? null }
      : EMPTY_DOCUMENTS,
    address: partner.address ?? {
      house_flat: null,
      street: null,
      city: null,
      state: null,
      pincode: null,
    },
    licence: partner.licence ?? { licence_number: null },
    vehicle: partner.vehicle ?? {
      vehicle_type: null,
      vehicle_model: null,
      vehicle_number: null,
      color: null,
      insurance_expiry_date: null,
    },
    bank: partner.bank ?? {
      account_holder_name: null,
      account_number: null,
      ifsc_code: null,
      upi_id: null,
    },
    wallet: normalizeWallet(partner.wallet),
  };
}

function normalizeWallet(wallet: PartnerWallet | null | undefined): PartnerWallet {
  return {
    balance: Number(wallet?.balance ?? 0),
    cash_pending: Number(wallet?.cash_pending ?? 0),
  };
}

export function getPartner(accessToken: string, publicId: string) {
  return apiRequest<PartnerDetail>(`/api/admin/partners/${publicId}/`, {
    method: "GET",
    accessToken,
  }).then(normalizePartner);
}

export function reviewPartner(
  accessToken: string,
  publicId: string,
  payload: PartnerReviewPayload,
) {
  return apiRequest<PartnerReviewResult>(`/api/admin/partners/${publicId}/review/`, {
    method: "POST",
    accessToken,
    body: payload,
  });
}

/** Receives the driver's full cash_pending. No body; partial receive is not supported. */
export function receivePartnerCash(accessToken: string, publicId: string) {
  return apiRequest<PartnerCashReceipt>(`/api/admin/partners/${publicId}/cash-receipt/`, {
    method: "POST",
    accessToken,
  });
}

export function formatRupees(amount: number | null | undefined): string {
  const n = Number(amount ?? 0);
  const value = Number.isFinite(n) ? n : 0;
  return (
    "₹" + value.toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
  );
}

export function formatPartnerPhone(p: {
  country_code?: string | null;
  phone_number?: string | null;
}): string {
  const code = p.country_code?.trim() || "";
  const phone = p.phone_number?.trim() || "";
  if (!code) return phone || "—";
  if (!phone) return code;
  return `${code} ${phone}`;
}

export function partnerStatusLabel(status: PartnerStatus | undefined): string {
  if (!status) return "Unknown";
  return status
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

export function formatPartnerDate(value: string | null | undefined): string {
  if (!value) return "—";
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const REJECT_FIELD_LABELS = Object.fromEntries(
  PARTNER_REJECT_FIELDS.map((f) => [f.value, f.label]),
) as Record<string, string>;

const REJECT_STEP_LABELS: Record<string, string> = {
  profile: "Profile",
  personal: "Personal",
  identity: "Identity",
  documents: "Documents",
  address: "Address",
  licence: "Licence",
  vehicle: "Vehicle",
  bank: "Bank",
};

export function partnerRejectFieldLabel(field: string): string {
  return REJECT_FIELD_LABELS[field] ?? field.replace(/_/g, " ");
}

export function partnerRejectStepLabel(step: string): string {
  return REJECT_STEP_LABELS[step] ?? step.charAt(0).toUpperCase() + step.slice(1);
}
