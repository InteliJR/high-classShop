import type { ProductCurrency } from "../lib/currency";
export type { ProductCurrency } from "../lib/currency";

// Substituto do tipo ENUM nos postgres
// Carro
export type estadoValues = 'novo'| 'seminovo'| 'colecao';
// Tipo/classificação específica é texto livre: existem produtos fora das
// classificações previstas, e travar a união rejeitaria em tempo de
// compilação um valor que o banco e a API aceitam. Os valores abaixo seguem
// como sugestão nos formulários (ver TipoComSugestoes), não como limite.
export type tipoCategoriaCarValues = string;
export type cambioCarValues = 'manual'| 'automatico'| 'cvt';
export type combustivelCarValues = 'gasolina'| 'alcool'| 'flex'| 'diesel'| 'eletrico'| 'hibrido';
// Barco
export type combustivelBoatsValues = 'diesel'| 'gasolina'| 'eletrico'| 'hibrido';
export type tipoEmbarcacaoBoatsValues = string;
export type tamanhoBoatsValues = 'ate_30_pes'|'30_50_pes'|'acima_50_pes';
// Aeronave
export type tipoAeronaveValues = string

// Filtros
// Carro
export interface FiltersCarMeta {
  // Busca textual no servidor: marca, modelo, estado ou ano exato (4 dígitos)
  search?: string;
    marca?: string;
    modelo?: string;
    ano_min?: number;
    ano_max?: number;
    preco_min?: number;
    preco_max?: number;
    currency?: ProductCurrency;
    estado?: estadoValues;
    tipo_categoria?:tipoCategoriaCarValues;
    cor?: string;
    km_max?: number;
    cambio?: cambioCarValues;
    combustivel?: combustivelCarValues;
    // Filtro adicional para vincular produtos a um especialista específico
    specialist_id?: string;
}
//Barco
export interface FiltersBoatsMeta {
  // Busca textual no servidor: marca, modelo, estado ou ano exato (4 dígitos)
  search?: string;
  marca?: string;
  modelo?: string;
  ano_min?: number;
  ano_max?: number;
  preco_min?: number;
  preco_max?: number;
  currency?: ProductCurrency;
  estado?: estadoValues;
  tipo_embarcacao?: tipoEmbarcacaoBoatsValues;
  tamanho?: tamanhoBoatsValues;
  fabricante?: string;
  combustivel?: combustivelBoatsValues;
  motor?: string;
  // Filtro adicional para vincular produtos a um especialista específico
  specialist_id?: string;
} 
// Aeronave
export interface FiltersAircraftsMeta {
  // Busca textual no servidor: marca, modelo, estado ou ano exato (4 dígitos)
  search?: string;
  marca?: string;
  modelo?: string;
  ano_min?: number;
  ano_max?: number;
  preco_min?: number;
  preco_max?: number;
  currency?: ProductCurrency;
  estado?: estadoValues;
  tipo_embarcacao?: tipoEmbarcacaoBoatsValues;
  categoria?: string;
  tipo_aeronave: tipoAeronaveValues;
  assentos_min: number;
  assentos_max: number;
  // Filtro adicional para vincular produtos a um especialista específico
  specialist_id?: string;
} 

//API
export interface ResponseAPI<T, S> {
    success: boolean;
    message: string;
    data: T[];
    meta: {
        pagination: PaginationMeta;
        filters: FiltersMeta<S>;
    }
}

// Utilizado como meta nas APIs
export interface FiltersMeta<T> {
    total_without_filters: number;
    applied_filters: T;
}
export interface PaginationMeta {
  current_page: number;
  per_page: number;
  total: number;
  total_pages: number;
  has_next: boolean;
  has_prev: boolean;
}

// Informações essenciais dos produtos
export interface Product {
  id: string;
  marca: string;
  modelo: string;
  descricao?: string;
  valor: number | string;
  currency: ProductCurrency;
  imageUrl?: string;
  images?: {
    id: number;
    image_url: string;
    is_primary: boolean;
  }[];
  ano?: number;
  estado?: string;
  // Opcionalmente vinculado a um especialista
  specialist_id?: string;
  // Campos específicos de Carros
  cor?: string;
  km?: number;
  cambio?: string;
  combustivel?: string;
  tipo_categoria?: string;
  // Campos específicos de Lanchas
  fabricante?: string;
  tamanho?: string;
  estilo?: string;
  motor?: string;
  ano_motor?: number;
  tipo_embarcacao?: string;
  descricao_completa?: string;
  acessorios?: string;
  // Campos específicos de Aeronaves
  categoria?: string;
  assentos?: number;
  tipo_aeronave?: string;
}

// Usuários
export type UserRole = 'CUSTOMER' |'CONSULTANT' |'SPECIALIST' |'ADMIN' |'OFFICE';
export type CivilState = 'SINGLE' |'MARRIED' |'DIVORCED' |'WIDOWED' |'SEPARATED' |'STABLE_UNION' ;
export type SpecialityType = 'CAR' |'BOAT' |'AIRCRAFT';

export interface CompanyBranding {
  id: string;
  name: string;
  logo?: string | null;
  logoUrl?: string | null;
  backgroundImageUrl?: string | null;
  color_identity?: string[];
  primary_color?: string | null;
  secondary_color?: string | null;
  slug?: string | null;
}

export interface UserProps {
  id: string;
  name: string;
  surname: string;
  email: string;
  cpf: string;
  rg: string;
  role: UserRole;
  civil_state?: CivilState;
  speciality?: SpecialityType;
  identification_number?: string;
  address_id?: string;
  consultant_id?: string;
  company_id?: string;
  bank?: string;
  agency?: string;
  checking_account?: string;
  company?: CompanyBranding | null;
  consultant?: {
    id: string;
    company?: CompanyBranding | null;
  } | null;
  created_at?: Date;
}

// Tipgem das informações de login
export interface LoginValues {
  email: string;
  password: string;
}

export interface ForgotPasswordValues {
  email: string;
}

export interface ResetPasswordValues {
  new_password: string;
  confirm_password: string;
}

// Tipagem das informações de registro
export interface RegisterValues {
  name: string;
  surname: string;
  email: string;
  cpf: string;
  rg: string;
  phone: string;
  password: string;
  civil_state?: CivilState;
  consultant_id?: string;
  company_slug?: string;
}

// Payload decodificado do token de referral
export interface ReferralTokenPayload {
  consultantId: string;
  email: string;
  consultantName?: string;
}
