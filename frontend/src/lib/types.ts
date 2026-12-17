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
  created_at?: string;
}

export interface User {
  id: string;
  email: string;
  name: string;
  phone: string;
  role: 'superadmin' | 'owner';
  is_active: boolean;
  created_at: string;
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
