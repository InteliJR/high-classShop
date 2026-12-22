import { useForm } from "react-hook-form";
import { useState, useEffect, useCallback } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { useAuth } from "../../store/authStateManager";
import CommonProductFields from "./CommonProductFields";
import CarFields from "./CarFields";
import BoatFields from "./BoatFields";
import AircraftFields from "./AircraftFields";
import { ImageUploader, type ImageData } from "../../components/shared/ImageUploader";
import {
  createCar,
  updateCar,
  type RawCar,
  importCarsCsv,
  getCarsCsvTemplate,
} from "../../services/cars.service";
import {
  createBoat,
  updateBoat,
  type RawBoat,
  importBoatsCsv,
  getBoatsCsvTemplate,
} from "../../services/boats.service";
import {
  createAircraft,
  updateAircraft,
  type RawAircraft,
  importAircraftsCsv,
  getAircraftsCsvTemplate,
} from "../../services/aircrafts.service";
import { assignProductToProcess } from "../../services/processes.service";
import {
  XlsxImporter,
  type CsvImportResponse,
} from "../../components/shared/XlsxImporter";
import { Dialog, DialogContent } from "../../components/ui/dialog";
import type { ProductCurrency, SpecialityType, UserRole } from "../../types/types";
import { getProductSaveErrorMessage } from "../../lib/product-error-message";
import { parseCurrencyValue } from "../../lib/currency";
import { useAdminSpecialistJourney } from "../../contexts/AdminSpecialistJourneyContext";
import { adminJourneyRoute } from "../../lib/admin-specialist-journey";
import { productsListRoute } from "../../lib/products-list-return";

type ProductType = "CAR" | "BOAT" | "AIRCRAFT";

interface ProductFormData {
  marca: string;
  modelo: string;
  ano: number;
  valor: number | string;
  currency: ProductCurrency;
  estado: string;
  [key: string]: any;
}

interface ProductFormProps {
  mode: "create" | "edit";
  productType?: ProductType;
  productData?: RawCar | RawBoat | RawAircraft;
  productId?: string;
  // Quando informado (cadastro disparado a partir de um processo em negociação),
  // o produto recém-criado é atribuído automaticamente a este processo.
  processId?: string;
}

export default function ProductForm({
  mode,
  productType: initialProductType,
  productData,
  productId,
  processId,
}: ProductFormProps) {
  const navigate = useNavigate();
  const location = useLocation();
  const user = useAuth((state) => state.user);
  const adminJourney = useAdminSpecialistJourney();
  // Volta para quem abriu o formulário: a lista geral do admin (returnTo) ou a
  // lista da jornada/do especialista, na mesma página e busca.
  const productsListPath =
    adminJourney?.returnTo ??
    productsListRoute(
      adminJourney ? adminJourneyRoute("products") : "/specialist/products",
      location.state,
    );
  const userSpeciality = (adminJourney?.specialist.speciality ??
    user?.speciality) as SpecialityType;
  const userRole = user?.role as UserRole;

  // Define o tipo de produto baseado na especialidade do usuário
  const [productType, setProductType] = useState<ProductType>(
    initialProductType || userSpeciality || "CAR",
  );
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [images, setImages] = useState<ImageData[]>([]);
  const [isCsvModalOpen, setIsCsvModalOpen] = useState(false);

  // Validação de autorização: ADMIN pode criar qualquer tipo, SPECIALIST só do seu tipo
  const canCreateProductType = useCallback(
    (type: ProductType): boolean => {
      if (userRole === "ADMIN") {
        return Boolean(adminJourney) && userSpeciality === type;
      }
      if (userRole === "SPECIALIST") {
        return userSpeciality === type;
      }
      return false;
    },
    [adminJourney, userRole, userSpeciality],
  );

  // Verificar se o usuário pode criar o tipo de produto selecionado
  const isAuthorized = canCreateProductType(productType);

  // Funções de import/template por tipo
  const handleCsvImport = useCallback(
    async (file: File): Promise<CsvImportResponse> => {
      if (!canCreateProductType(productType)) {
        throw {
          message: `Você não tem permissão para criar ${productType === "CAR" ? "carros" : productType === "BOAT" ? "lanchas" : "aeronaves"}.`,
        };
      }

      switch (productType) {
        case "CAR":
          return importCarsCsv(file);
        case "BOAT":
          return importBoatsCsv(file);
        case "AIRCRAFT":
          return importAircraftsCsv(file);
      }
    },
    [productType, canCreateProductType],
  );

  const handleDownloadXlsxTemplate = useCallback(async (): Promise<void> => {
    switch (productType) {
      case "CAR":
        return getCarsCsvTemplate();
      case "BOAT":
        return getBoatsCsvTemplate();
      case "AIRCRAFT":
        return getAircraftsCsvTemplate();
    }
  }, [productType]);

  const {
    register,
    handleSubmit,
    formState: { errors },
    reset,
    setError,
  } = useForm<ProductFormData>({
    defaultValues: productData
      ? { ...productData, valor: parseCurrencyValue(productData.valor) ?? "" }
      : {},
  });

  // Função para converter URL de imagem para base64
  const urlToBase64 = async (url: string): Promise<string> => {
    try {
      const response = await fetch(url, { mode: "cors" });
      if (!response.ok) {
        throw new Error(`HTTP error! status: ${response.status}`);
      }
      const blob = await response.blob();
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsDataURL(blob);
      });
    } catch (error) {
      console.error("Erro ao converter URL para base64:", error);
      // Retornar a URL original como fallback
      return url;
    }
  };

  // Atualiza o formulário quando os dados do produto mudam
  useEffect(() => {
    const loadProductData = async () => {
      if (productData) {
        reset({
          ...productData,
          valor: parseCurrencyValue(productData.valor) ?? "",
        });

        // Carregar imagens existentes no modo de edição
        if (
          mode === "edit" &&
          productData.images &&
          productData.images.length > 0
        ) {
          // Converter URLs do S3 para base64
          const existingImages: ImageData[] = await Promise.all(
            productData.images.map(async (img: any) => ({
              id: img.id,
              data: await urlToBase64(img.image_url), // Converter URL para base64
              is_primary: img.is_primary,
              preview: img.image_url, // Manter URL para preview
              isExisting: true,
            })),
          );
          setImages(existingImages);
        }
      }
    };

    loadProductData();
  }, [productData, reset, mode]);

  const onSubmit = async (data: any) => {
    // Validar autorização antes de enviar
    if (!canCreateProductType(productType)) {
      window.alert(
        `Você não tem permissão para ${mode === "create" ? "criar" : "editar"} ${productType === "CAR" ? "carros" : productType === "BOAT" ? "lanchas" : "aeronaves"}.`,
      );
      return;
    }

    const amount = parseCurrencyValue(data.valor);
    if (amount === null || amount <= 0) {
      setError("valor", {
        type: "validate",
        message: "Informe um valor válido maior que 0",
      });
      return;
    }

    // Validar que pelo menos uma imagem foi adicionada
    if (images.length === 0) {
      window.alert("Ao menos uma imagem é obrigatória para o produto.");
      return;
    }

    setIsSubmitting(true);
    try {
      // Remove campos vazios e converte valores numéricos
      const formattedData: any = {
        marca: data.marca,
        modelo: data.modelo,
        identificador: data.identificador,
        ano: Number(data.ano),
        valor: amount,
        currency: data.currency ?? "BRL",
        estado: data.estado,
      };

      // Vincula o produto ao especialista logado (quando aplicável)
      if (mode === "create") {
        if (user?.role === "SPECIALIST" && user.id) {
          formattedData.specialist_id = user.id;
        } else if (user?.role === "ADMIN" && adminJourney) {
          formattedData.specialist_id = adminJourney.targetSpecialistId;
        }
      }

      // Adiciona campos específicos de cada tipo de produto (apenas se preenchidos)
      if (productType === "CAR") {
        if (data.cor) formattedData.cor = data.cor;
        if (data.km) formattedData.km = Number(data.km);
        if (data.cambio) formattedData.cambio = data.cambio;
        if (data.combustivel) formattedData.combustivel = data.combustivel;
        if (data.tipo_categoria)
          formattedData.tipo_categoria = data.tipo_categoria;
        if (data.descricao) formattedData.descricao = data.descricao;
      } else if (productType === "BOAT") {
        if (data.fabricante) formattedData.fabricante = data.fabricante;
        if (data.tamanho) formattedData.tamanho = data.tamanho;
        if (data.estilo) formattedData.estilo = data.estilo;
        if (data.combustivel) formattedData.combustivel = data.combustivel;
        if (data.motor) formattedData.motor = data.motor;
        if (data.ano_motor) formattedData.ano_motor = Number(data.ano_motor);
        if (data.tipo_embarcacao)
          formattedData.tipo_embarcacao = data.tipo_embarcacao;
        if (data.descricao_completa)
          formattedData.descricao_completa = data.descricao_completa;
        if (data.acessorios) formattedData.acessorios = data.acessorios;
      } else if (productType === "AIRCRAFT") {
        if (data.categoria) formattedData.categoria = data.categoria;
        if (data.assentos) formattedData.assentos = Number(data.assentos);
        if (data.tipo_aeronave)
          formattedData.tipo_aeronave = data.tipo_aeronave;
        if (data.descricao) formattedData.descricao = data.descricao;
      }

      // Adicionar TODAS as imagens (existentes já foram convertidas para base64)
      if (images.length > 0) {
        formattedData.images = images.map((img) => ({
          data: img.data,
          is_primary: img.is_primary,
        }));
      }

      if (mode === "create") {
        // Criar novo produto
        let createdId: string;
        if (productType === "CAR") {
          createdId = (await createCar(formattedData)).id;
        } else if (productType === "BOAT") {
          createdId = (await createBoat(formattedData)).id;
        } else {
          createdId = (await createAircraft(formattedData)).id;
        }

        if (processId) {
          // Cadastro disparado a partir de um processo — vincula automaticamente
          try {
            await assignProductToProcess(processId, productType, createdId);
            window.alert("Produto criado e vinculado ao processo com sucesso!");
            navigate(
              adminJourney
                ? adminJourneyRoute("negotiation", processId)
                : `/processes/${processId}/negotiation`,
            );
            return;
          } catch (assignError: any) {
            console.error("Erro ao vincular produto ao processo:", assignError);
            window.alert(
              "Produto criado, mas não foi possível vinculá-lo automaticamente ao processo. Use a tela de seleção de produto para vinculá-lo manualmente.",
            );
            navigate(productsListPath);
            return;
          }
        }

        window.alert("Produto criado com sucesso!");
      } else {
        // Editar produto existente
        if (!productId) {
          throw new Error("ID do produto não fornecido");
        }
        if (productType === "CAR") {
          await updateCar(productId, formattedData);
        } else if (productType === "BOAT") {
          await updateBoat(productId, formattedData);
        } else if (productType === "AIRCRAFT") {
          await updateAircraft(productId, formattedData);
        }
        window.alert("Produto atualizado com sucesso!");
      }

      // Navega para a lista de produtos
      navigate(productsListPath);
    } catch (error: any) {
      console.error("Erro ao salvar produto:", error);

      window.alert(`Erro: ${getProductSaveErrorMessage(error)}`);
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <form onSubmit={handleSubmit(onSubmit)} className="flex flex-col gap-6">
      {/* Alerta de autorização se não autorizado */}
      {!isAuthorized && (
        <div className="bg-red-50 border border-red-200 rounded-lg p-4">
          <p className="text-red-800 font-semibold">
            Voce nao tem permissao para criar{" "}
            {productType === "CAR"
              ? "carros"
              : productType === "BOAT"
                ? "lanchas"
                : "aeronaves"}
            .
          </p>
          <p className="text-red-600 text-sm mt-1">
            Sua especialidade é: {userSpeciality || "não definida"}. Apenas
            ADMIN pode criar qualquer tipo de produto.
          </p>
        </div>
      )}

      {/* Seletor de Tipo de Produto (apenas no modo criar e se for ADMIN sem especialidade) */}
      {mode === "create" && userRole === "ADMIN" && !adminJourney && (
        <div className="flex flex-col gap-2">
          <label
            htmlFor="productType"
            className="text-lg font-semibold text-text-primary"
          >
            Tipo de Produto *
          </label>
          <select
            id="productType"
            value={productType}
            onChange={(e) => setProductType(e.target.value as ProductType)}
            className="px-4 py-3 border border-gray-300 rounded-md focus:outline-none focus:ring-2 focus:ring-blue-500 text-base"
          >
            <option value="CAR">Carro</option>
            <option value="BOAT">Lancha</option>
            <option value="AIRCRAFT">Aeronave</option>
          </select>
        </div>
      )}

      {/* Mostra a especialidade do usuário (se tiver) */}
      {mode === "create" && userSpeciality && userRole !== "ADMIN" && (
        <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
          <p className="text-sm text-blue-800">
            <span className="font-semibold">Categoria:</span>{" "}
            {productType === "CAR" && "Carros de Alto Padrão"}
            {productType === "BOAT" && "Lanchas e Embarcações"}
            {productType === "AIRCRAFT" && "Aeronaves Executivas"}
          </p>
        </div>
      )}

      {/* Botao para abrir modal de importacao XLSX - apenas no modo criar */}
      {mode === "create" && !adminJourney && (
        <div className="border-t pt-6">
          <div className="flex items-center gap-4">
            <h3 className="text-lg font-semibold text-text-primary">
              Importação em Lote
            </h3>
            <button
              type="button"
              onClick={() => setIsCsvModalOpen(true)}
              disabled={!isAuthorized || isSubmitting}
              className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition disabled:bg-gray-400 disabled:cursor-not-allowed"
            >
              Upload Planilha
            </button>
          </div>
          <p className="text-gray-500 text-sm mt-2">
            Importe vários produtos de uma vez usando a planilha modelo (.xlsx) ou um .csv.
          </p>
        </div>
      )}

      {/* Modal de importacao XLSX */}
      <Dialog open={isCsvModalOpen} onOpenChange={setIsCsvModalOpen}>
        <DialogContent
          open={isCsvModalOpen}
          title={`Importar ${productType === "CAR" ? "Carros" : productType === "BOAT" ? "Lanchas" : "Aeronaves"} via planilha`}
          className="w-[min(672px,92vw)]"
        >
          <XlsxImporter
            productType={productType}
            onImport={handleCsvImport}
            onDownloadTemplate={handleDownloadXlsxTemplate}
            disabled={!isAuthorized || isSubmitting}
            onSuccess={() => setIsCsvModalOpen(false)}
          />
        </DialogContent>
      </Dialog>

      {/* Campos Comuns */}
      <div className="grid grid-cols-2 gap-4">
        <CommonProductFields
          register={register}
          errors={errors}
          productType={productType}
        />
      </div>

      {/* Campos Específicos por Tipo */}
      <div className="border-t pt-6">
        <h3 className="text-lg font-semibold text-text-primary mb-4">
          Informações Específicas
        </h3>
        <div className="grid grid-cols-2 gap-4">
          {productType === "CAR" && (
            <CarFields register={register} errors={errors} />
          )}
          {productType === "BOAT" && (
            <BoatFields register={register} errors={errors} />
          )}
          {productType === "AIRCRAFT" && (
            <AircraftFields register={register} errors={errors} />
          )}
        </div>
      </div>

      {/* Upload de Imagens */}
      <div className="border-t pt-6">
        <h3 className="text-lg font-semibold text-text-primary mb-4">
          Imagens do Produto
        </h3>
        <ImageUploader
          images={images}
          onChange={setImages}
          maxImages={10}
          maxSizeMB={5}
        />
      </div>

      {/* Botões de Ação */}
      <div className="flex gap-4 justify-end border-t pt-6">
        <button
          type="button"
          onClick={() =>
            navigate(productsListPath)
          }
          className="px-6 py-2 border border-gray-300 rounded-md text-gray-700 hover:bg-gray-50 transition"
          disabled={isSubmitting}
        >
          Cancelar
        </button>
        <button
          type="submit"
          className="px-6 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 transition disabled:bg-gray-400"
          disabled={isSubmitting || !isAuthorized}
        >
          {isSubmitting
            ? "Salvando..."
            : mode === "create"
              ? "Criar Produto"
              : "Salvar Alterações"}
        </button>
      </div>
    </form>
  );
}
