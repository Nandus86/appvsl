export type NicheKey = 'barbearia' | 'salao' | 'estetica' | 'servicos';

export interface ServiceItem {
  id: string;
  name: string;
  cat: string;
  price: number;
  old: number | null;
  dur: number;
  art: string;
  img?: string;
  desc: string;
}

export interface TeamMember {
  id: string;
  name: string;
  role: string;
  rate: string;
  color: string;
  img?: string;
}

export interface CouponItem {
  code: string;
  off: number;
}

export interface BlockItem {
  id: string;
  type: string;
  title: string;
  on: boolean;
  eyebrow?: string;
  head?: string;
  sub?: string;
  cta?: string;
  body?: string;
  hours?: string;
  amenities?: string;
  items?: Array<Record<string, any>>;
}

export interface AppConfig {
  name: string;
  color: string;
  bg: 'claro' | 'creme' | 'escuro';
  font: 'fraunces' | 'playfair' | 'poppins';
  radius: number;
  layout: 'grid' | 'list';
  cover: string;
  covers: string[];
  whatsapp: string;
  address: string;
  hoursText: string;
  support: string;
  privacy: string;
  allowAnyPro: boolean;
  channels: {
    app: boolean;
    wa: boolean;
    fab: boolean;
    waTpl: string;
  };
  schedule: {
    days: number[];
    open: string;
    close: string;
    step: number;
  };
  pay: {
    local: boolean;
    pix: boolean;
    pixPct: number;
    card: boolean;
  };
  loyalty?: LoyaltyConfig;
  customerFields?: CustomerFieldsConfig;
  services: ServiceItem[];
  team: TeamMember[];
  coupons: CouponItem[];
  blocks: BlockItem[];
}

export interface LoyaltyConfig {
  enabled: boolean;
  stampsNeeded: number;
  rewardTitle: string;
  rewardPct: number;
}

export interface CustomerFieldsConfig {
  askInApp: boolean;
  fields: {
    birth_date: boolean;
    cpf: boolean;
    instagram: boolean;
    address: boolean;
    referral_source: boolean;
    preferences: boolean;
    allergies: boolean;
  };
  customQuestions: string[];
}

export interface CustomerProfile {
  id: string;
  name: string;
  phone: string;
  email: string;
  stamps: number;
  total_visits: number;
  rewards_available: number;
  rewards_redeemed: number;
  last_visit_at?: string | null;
  birth_date?: string;
  cpf?: string;
  instagram?: string;
  address?: string;
  referral_source?: string;
  preferences?: string;
  allergies?: string;
  extra_answers?: Record<string, string>;
  notes?: string;
  profile_requested?: boolean;
  profile_completed?: boolean;
  is_active?: boolean;
  created_at?: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: 'superadmin' | 'owner' | 'staff';
  is_active: boolean;
  created_at: string;
}

export interface StaffAccount {
  id: string;
  tenant_id: string;
  user_id?: string | null;
  team_key?: string;
  name: string;
  role_title: string;
  phone: string;
  email: string;
  color: string;
  commission_pct: number;
  is_active: boolean;
  notes?: string;
  has_login?: boolean;
  bookings_count?: number;
  revenue_total?: number;
  commission_pending?: number;
  commission_paid?: number;
  created_at?: string;
}

export interface FinancialTx {
  id: string;
  tenant_id: string;
  tx_type: 'entrada' | 'saida';
  category: string;
  description: string;
  amount: number;
  payment_method: string;
  status: 'Pago' | 'Pendente';
  tx_date: string;
  staff_id?: string | null;
  staff_name?: string;
  booking_id?: string | null;
  created_at?: string;
}

export interface Tenant {
  id: string;
  owner_id: string;
  slug: string;
  name: string;
  niche: string;
  status: 'active' | 'pending' | 'blocked';
  blocked_reason: string;
  plan: string;
  max_services: number;
  max_pros: number;
  published: boolean;
  published_at: string | null;
  approved_at: string | null;
  draft_config: AppConfig;
  published_config: AppConfig | Record<string, never>;
  created_at: string;
  updated_at: string;
}

export interface BookingRecord {
  id: string;
  code: string;
  customer_name: string;
  customer_phone?: string;
  note?: string;
  booking_date: string;
  booking_time: string;
  duration_min: number;
  pro_id?: string;
  pro_name: string;
  services_text: string;
  total: number;
  coupon_code?: string;
  loyalty_awarded?: boolean;
  loyalty_redeemed?: boolean;
  payment_method?: string;
  payment_status?: 'Pendente' | 'Pago';
  paid_amount?: number;
  staff_id?: string | null;
  commission_pct?: number;
  commission_amount?: number;
  commission_status?: 'Pendente' | 'Pago' | 'Isento';
  commission_paid_at?: string | null;
  channel: string;
  status: string;
  created_at?: string;
  wa_message?: string;
  wa_url?: string;
}

export interface PushItem {
  id: string;
  title: string;
  message: string;
  audience: string;
  scheduled_for: string | null;
  status: string;
  created_at: string;
}
