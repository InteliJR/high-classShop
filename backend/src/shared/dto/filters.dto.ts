//Fltro dos tipos
//Carro
// Substituto do tipo ENUM nos postgres
export type estadoValues = ['novo', 'seminovo', 'colecao'];
// Tipo/classificação específica é texto livre — o especialista pode cadastrar
// um tipo fora da lista. As listas antigas viram sugestão no formulário, não
// restrição de tipo. (Eram tuplas, não uniões: o campo acabava tipado como um
// array de 6 posições, que nunca correspondeu ao valor real.)
export type tipoCategoriaCarValues = string;
export type cambioCarValues = ['manual', 'automatico', 'cvt'];
export type combustivelCarValues = [
  'gasolina',
  'alcool',
  'flex',
  'diesel',
  'eletrico',
  'hibrido',
];
export class FiltersCarMeta {
  search?: string;
  marca?: string;
  modelo?: string;
  ano_min?: number;
  ano_max?: number;
  preco_min?: number;
  preco_max?: number;
  // Moeda da faixa de preço (sem cotação, a faixa vale numa moeda só)
  currency?: string;
  estado?: estadoValues;
  tipo_categoria?: tipoCategoriaCarValues;
  cor?: string;
  km_max?: number;
  cambio?: cambioCarValues;
  combustivel?: combustivelCarValues;
  // Filtro adicional para vincular produtos a um especialista específico
  specialist_id?: string;
  // Gestão de produtos: active | inactive (ausente = os dois)
  status?: string;
}
export class ContainsCarFilters {
  marca?: string;
  modelo?: string;
  cor?: string;
}

export class ExactCarFilters {
  estado?: estadoValues;
  tipo_categoria?: tipoCategoriaCarValues;
  cambio?: cambioCarValues;
  combustivel?: combustivelCarValues;
}

// Barco
export type combustivelBoatValues = [
  'diesel',
  'gasolina',
  'eletrico',
  'hibrido',
];
export type tipoEmbarcacaoBoatValues = string;
export type tamanhoBoatValues = ['ate_30_pes', '30_50_pes', 'acima_50_pes'];
export class FiltersBoatMeta {
  search?: string;
  marca?: string;
  modelo?: string;
  ano_min?: number;
  ano_max?: number;
  preco_min?: number;
  preco_max?: number;
  // Moeda da faixa de preço (sem cotação, a faixa vale numa moeda só)
  currency?: string;
  estado?: estadoValues;
  tipo_embarcacao?: tipoEmbarcacaoBoatValues;
  tamanho?: tamanhoBoatValues;
  fabricante?: string;
  combustivel?: combustivelBoatValues;
  motor?: string;
  // Filtro adicional para vincular produtos a um especialista específico
  specialist_id?: string;
  // Gestão de produtos: active | inactive (ausente = os dois)
  status?: string;
}
export class ExactBoatFilters {
  estado?: estadoValues;
  tipo_embarcacao?: tipoEmbarcacaoBoatValues;
  tamanho?: tamanhoBoatValues;
  combustivel?: combustivelBoatValues;
}

export class ContainsBoatFilters {
  marca?: string;
  modelo?: string;
  fabricante?: string;
  motor?: string;
}

// Aeronaves
export type tipoAeronaveValues = string;
export class FiltersAircraftMeta {
  search?: string;
  marca?: string;
  modelo?: string;
  ano_min?: number;
  ano_max?: number;
  preco_min?: number;
  preco_max?: number;
  // Moeda da faixa de preço (sem cotação, a faixa vale numa moeda só)
  currency?: string;
  estado?: estadoValues;
  categoria?: string;
  tipo_aeronave?: tipoAeronaveValues;
  assentos_min?: number;
  assentos_max?: number;
  // Filtro adicional para vincular produtos a um especialista específico
  specialist_id?: string;
  // Gestão de produtos: active | inactive (ausente = os dois)
  status?: string;
}
export class ExactAircraftFilters {
  tipo_aeronave?: tipoAeronaveValues;
  estado?: estadoValues;
}
export class ContainsAircraftFilters {
  marca?: string;
  modelo?: string;
  categoria?: string;
}

// MetaData de filtros
export class FiltersDto<T> {
  total_without_filters: number;
  applied_filters: T;
}
