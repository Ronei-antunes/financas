var e=`-- Finanças da casa: estrutura inicial (Supabase / Postgres)
-- Dinheiro em centavos (BIGINT). Datas em DATE. Competência = 'AAAA-MM'.
-- Login é do Supabase Auth (auth.users); "usuario" liga a pessoa da casa ao login.

CREATE TABLE usuario (
  id_usuario      SERIAL PRIMARY KEY,
  id_auth         UUID         NOT NULL UNIQUE,
  nome            VARCHAR(60)  NOT NULL,
  email           VARCHAR(120) NOT NULL,
  ativo           BOOLEAN      NOT NULL DEFAULT TRUE,
  criado_em       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- e-mails autorizados a entrar na casa (além do primeiro usuário)
CREATE TABLE convite (
  id_convite      SERIAL PRIMARY KEY,
  email           VARCHAR(120) NOT NULL UNIQUE CHECK (email = lower(email)),
  criado_em       TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE FUNCTION usuario_atual() RETURNS INTEGER
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT id_usuario FROM usuario WHERE id_auth = auth.uid() AND ativo
$$;

CREATE FUNCTION eh_membro() RETURNS BOOLEAN
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM usuario WHERE id_auth = auth.uid() AND ativo)
$$;

CREATE TABLE categoria (
  id_categoria    SERIAL PRIMARY KEY,
  nome            VARCHAR(40)  NOT NULL,
  tipo            CHAR(1)      NOT NULL CHECK (tipo IN ('D','R')),
  ativo           BOOLEAN      NOT NULL DEFAULT TRUE,
  UNIQUE (nome, tipo)
);

CREATE TABLE conta (
  id_conta                SERIAL PRIMARY KEY,
  nome                    VARCHAR(40)  NOT NULL,
  tipo                    VARCHAR(12)  NOT NULL CHECK (tipo IN ('CORRENTE','POUPANCA','DINHEIRO','DIGITAL','INVESTIMENTO')),
  banco                   VARCHAR(40),
  saldo_inicial_centavos  BIGINT       NOT NULL DEFAULT 0,
  ativo                   BOOLEAN      NOT NULL DEFAULT TRUE
);

CREATE TABLE cartao (
  id_cartao               SERIAL PRIMARY KEY,
  nome                    VARCHAR(40)  NOT NULL,
  banco                   VARCHAR(40)  NOT NULL,
  bandeira                VARCHAR(20),
  final_cartao            VARCHAR(4),
  limite_centavos         BIGINT       NOT NULL DEFAULT 0 CHECK (limite_centavos >= 0),
  dia_fechamento          SMALLINT     NOT NULL CHECK (dia_fechamento BETWEEN 1 AND 31),
  dia_vencimento          SMALLINT     NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 31),
  id_conta_pagamento      INTEGER      REFERENCES conta(id_conta),
  id_usuario_titular      INTEGER      REFERENCES usuario(id_usuario),
  ativo                   BOOLEAN      NOT NULL DEFAULT TRUE
);

CREATE TABLE compra (
  id_compra               SERIAL PRIMARY KEY,
  id_cartao               INTEGER      NOT NULL REFERENCES cartao(id_cartao),
  data_compra             DATE         NOT NULL,
  descricao               VARCHAR(120) NOT NULL,
  id_categoria            INTEGER      REFERENCES categoria(id_categoria),
  valor_total_centavos    BIGINT       NOT NULL CHECK (valor_total_centavos <> 0),
  quantidade_parcelas     SMALLINT     NOT NULL CHECK (quantidade_parcelas BETWEEN 1 AND 120),
  origem                  VARCHAR(10)  NOT NULL DEFAULT 'MANUAL',
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  criado_em               TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE parcela (
  id_parcela              SERIAL PRIMARY KEY,
  id_compra               INTEGER      NOT NULL REFERENCES compra(id_compra) ON DELETE CASCADE,
  numero_parcela          SMALLINT     NOT NULL,
  competencia             CHAR(7)      NOT NULL,
  competencia_original    CHAR(7)      NOT NULL,
  valor_centavos          BIGINT       NOT NULL,
  antecipada              BOOLEAN      NOT NULL DEFAULT FALSE,
  UNIQUE (id_compra, numero_parcela)
);
CREATE INDEX ix_parcela_competencia ON parcela (competencia);

-- Pagamento de fatura (a fatura em si é calculada pelas parcelas da competência)
CREATE TABLE fatura (
  id_fatura               SERIAL PRIMARY KEY,
  id_cartao               INTEGER      NOT NULL REFERENCES cartao(id_cartao),
  competencia             CHAR(7)      NOT NULL,
  valor_pago_centavos     BIGINT       NOT NULL,
  data_pagamento          DATE         NOT NULL,
  id_conta                INTEGER      REFERENCES conta(id_conta),
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  UNIQUE (id_cartao, competencia)
);

-- Despesas e receitas fixas (modelo)
CREATE TABLE recorrente (
  id_recorrente           SERIAL PRIMARY KEY,
  tipo                    CHAR(1)      NOT NULL CHECK (tipo IN ('D','R')),
  descricao               VARCHAR(80)  NOT NULL,
  id_categoria            INTEGER      REFERENCES categoria(id_categoria),
  dia_vencimento          SMALLINT     NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 31),
  valor_centavos          BIGINT       NOT NULL CHECK (valor_centavos >= 0),
  valor_estimado          BOOLEAN      NOT NULL DEFAULT FALSE,
  competencia_inicio      CHAR(7)      NOT NULL,
  competencia_fim         CHAR(7),
  id_conta                INTEGER      REFERENCES conta(id_conta),
  ativo                   BOOLEAN      NOT NULL DEFAULT TRUE
);

-- O que aconteceu com a recorrente no mês (valor real, pago)
CREATE TABLE recorrente_mes (
  id_recorrente_mes       SERIAL PRIMARY KEY,
  id_recorrente           INTEGER      NOT NULL REFERENCES recorrente(id_recorrente) ON DELETE CASCADE,
  competencia             CHAR(7)      NOT NULL,
  valor_real_centavos     BIGINT,
  pago                    BOOLEAN      NOT NULL DEFAULT FALSE,
  data_pagamento          DATE,
  id_conta                INTEGER      REFERENCES conta(id_conta),
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  UNIQUE (id_recorrente, competencia)
);

-- Despesas e receitas avulsas (Pix, débito, dinheiro, boleto, transferência)
CREATE TABLE lancamento (
  id_lancamento           SERIAL PRIMARY KEY,
  tipo                    CHAR(1)      NOT NULL CHECK (tipo IN ('D','R')),
  data_lancamento         DATE         NOT NULL,
  descricao               VARCHAR(120) NOT NULL,
  valor_centavos          BIGINT       NOT NULL CHECK (valor_centavos > 0),
  id_categoria            INTEGER      REFERENCES categoria(id_categoria),
  id_conta                INTEGER      REFERENCES conta(id_conta),
  forma                   VARCHAR(12)  NOT NULL DEFAULT 'PIX' CHECK (forma IN ('PIX','DEBITO','DINHEIRO','BOLETO','TRANSFERENCIA','OUTRO')),
  pago                    BOOLEAN      NOT NULL DEFAULT TRUE,
  codigo_barras           VARCHAR(48),
  origem                  VARCHAR(10)  NOT NULL DEFAULT 'MANUAL',
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  criado_em               TIMESTAMPTZ  NOT NULL DEFAULT now()
);
CREATE INDEX ix_lancamento_data ON lancamento (data_lancamento);

CREATE TABLE importacao (
  id_importacao           SERIAL PRIMARY KEY,
  nome_arquivo            VARCHAR(200) NOT NULL,
  formato                 VARCHAR(4)   NOT NULL,
  id_cartao               INTEGER      REFERENCES cartao(id_cartao),
  id_conta                INTEGER      REFERENCES conta(id_conta),
  competencia             CHAR(7),
  quantidade_itens        INTEGER      NOT NULL DEFAULT 0,
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  criado_em               TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE importacao_item (
  id_importacao_item      SERIAL PRIMARY KEY,
  id_importacao           INTEGER      NOT NULL REFERENCES importacao(id_importacao) ON DELETE CASCADE,
  chave_unica             TEXT         NOT NULL UNIQUE,
  id_compra               INTEGER      REFERENCES compra(id_compra) ON DELETE CASCADE,
  id_lancamento           INTEGER      REFERENCES lancamento(id_lancamento) ON DELETE CASCADE
);

INSERT INTO categoria (nome, tipo) VALUES
  ('Mercado','D'),('Casa','D'),('Contas de consumo','D'),('Saúde','D'),('Carro','D'),('Transporte','D'),
  ('Educação','D'),('Lazer','D'),('Restaurante','D'),('Assinaturas','D'),('Vestuário','D'),('Pets','D'),
  ('Presentes','D'),('Impostos e taxas','D'),('Outros','D'),
  ('Salário','R'),('Renda extra','R'),('Reembolso','R'),('Rendimentos','R'),('Outras receitas','R');
`,t=`-- Segurança (RLS) e funções chamadas pelo app.
-- Regra única: só quem está na tabela usuario (ativo) enxerga e altera os dados da casa.
-- O papel "anon" (sem login) não acessa nada.

-- ---------------------------------------------------------------- RLS
ALTER TABLE usuario         ENABLE ROW LEVEL SECURITY;
ALTER TABLE convite         ENABLE ROW LEVEL SECURITY;
ALTER TABLE categoria       ENABLE ROW LEVEL SECURITY;
ALTER TABLE conta           ENABLE ROW LEVEL SECURITY;
ALTER TABLE cartao          ENABLE ROW LEVEL SECURITY;
ALTER TABLE compra          ENABLE ROW LEVEL SECURITY;
ALTER TABLE parcela         ENABLE ROW LEVEL SECURITY;
ALTER TABLE fatura          ENABLE ROW LEVEL SECURITY;
ALTER TABLE recorrente      ENABLE ROW LEVEL SECURITY;
ALTER TABLE recorrente_mes  ENABLE ROW LEVEL SECURITY;
ALTER TABLE lancamento      ENABLE ROW LEVEL SECURITY;
ALTER TABLE importacao      ENABLE ROW LEVEL SECURITY;
ALTER TABLE importacao_item ENABLE ROW LEVEL SECURITY;

-- usuario: membros leem e editam (nome/ativo); entrada só pela função entrar_casa
CREATE POLICY usuario_ler     ON usuario FOR SELECT TO authenticated USING (eh_membro());
CREATE POLICY usuario_alterar ON usuario FOR UPDATE TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());

CREATE POLICY membro_tudo ON convite         FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON categoria       FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON conta           FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON cartao          FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON compra          FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON parcela         FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON fatura          FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON recorrente      FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON recorrente_mes  FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON lancamento      FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON importacao      FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON importacao_item FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());

REVOKE ALL ON ALL TABLES    IN SCHEMA public FROM anon;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO authenticated;

-- ---------------------------------------------------------------- entrada na casa
-- Quem sou eu na casa (null se ainda não entrou)
CREATE FUNCTION meu_usuario() RETURNS JSONB
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT to_jsonb(u) - 'id_auth' FROM usuario u WHERE u.id_auth = auth.uid()
$$;

-- O 1º login vira dono da casa; os demais só entram com convite pelo e-mail
CREATE FUNCTION entrar_casa(p_nome TEXT) RETURNS JSONB
  LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_uid   UUID := auth.uid();
  v_email TEXT := lower(coalesce(auth.jwt() ->> 'email', ''));
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'Faça login'; END IF;
  IF EXISTS (SELECT 1 FROM usuario WHERE id_auth = v_uid) THEN RETURN meu_usuario(); END IF;
  IF coalesce(trim(p_nome), '') = '' THEN RAISE EXCEPTION 'Nome é obrigatório'; END IF;
  PERFORM pg_advisory_xact_lock(4242);
  IF EXISTS (SELECT 1 FROM usuario) AND NOT EXISTS (SELECT 1 FROM convite WHERE email = v_email) THEN
    RAISE EXCEPTION 'Este e-mail não foi convidado para a casa';
  END IF;
  INSERT INTO usuario (id_auth, nome, email) VALUES (v_uid, left(trim(p_nome), 60), v_email);
  DELETE FROM convite WHERE email = v_email;
  RETURN meu_usuario();
END $$;

-- ---------------------------------------------------------------- operações atômicas
-- (SECURITY INVOKER: rodam com as permissões e o RLS de quem chama)

-- p = {compra: {...}, parcelas: [{numero, competencia, valor}]}
CREATE FUNCTION criar_compra(p JSONB) RETURNS INTEGER
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_id INTEGER;
  c JSONB := p -> 'compra';
BEGIN
  IF (SELECT coalesce(sum((x ->> 'valor')::BIGINT), 0) FROM jsonb_array_elements(p -> 'parcelas') x) <> (c ->> 'valor_total_centavos')::BIGINT
     OR jsonb_array_length(p -> 'parcelas') <> (c ->> 'quantidade_parcelas')::INTEGER THEN
    RAISE EXCEPTION 'Parcelas não fecham com o total da compra';
  END IF;
  INSERT INTO compra (id_cartao, data_compra, descricao, id_categoria, valor_total_centavos, quantidade_parcelas, origem)
  VALUES ((c ->> 'id_cartao')::INTEGER, (c ->> 'data_compra')::DATE, c ->> 'descricao', nullif(c ->> 'id_categoria', '')::INTEGER,
          (c ->> 'valor_total_centavos')::BIGINT, (c ->> 'quantidade_parcelas')::SMALLINT, coalesce(c ->> 'origem', 'MANUAL'))
  RETURNING id_compra INTO v_id;
  INSERT INTO parcela (id_compra, numero_parcela, competencia, competencia_original, valor_centavos)
  SELECT v_id, (x ->> 'numero')::SMALLINT, x ->> 'competencia', x ->> 'competencia', (x ->> 'valor')::BIGINT
    FROM jsonb_array_elements(p -> 'parcelas') x;
  RETURN v_id;
END $$;

-- p_parcelas = [{numero, competencia, valor}] já calculadas pela regra de antecipação
CREATE FUNCTION antecipar_parcelas(p_id_compra INTEGER, p_parcelas JSONB) RETURNS VOID
  LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  UPDATE parcela p SET competencia = x ->> 'competencia', valor_centavos = (x ->> 'valor')::BIGINT, antecipada = TRUE
    FROM jsonb_array_elements(p_parcelas) x
   WHERE p.id_compra = p_id_compra AND p.numero_parcela = (x ->> 'numero')::SMALLINT;
  UPDATE compra SET valor_total_centavos = (SELECT sum(valor_centavos) FROM parcela WHERE id_compra = p_id_compra)
   WHERE id_compra = p_id_compra;
END $$;

-- p = {importacao: {...}, itens: [{chave, compra?, parcelas?, lancamento?}]}
CREATE FUNCTION importar(p JSONB) RETURNS JSONB
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  i JSONB; l JSONB;
  v_imp INTEGER; v_compra INTEGER; v_lanc INTEGER;
  v_criados INTEGER := 0; v_ignorados INTEGER := 0;
BEGIN
  INSERT INTO importacao (nome_arquivo, formato, id_cartao, id_conta, competencia)
  VALUES (left(coalesce(p -> 'importacao' ->> 'nome_arquivo', 'arquivo'), 200), p -> 'importacao' ->> 'formato',
          nullif(p -> 'importacao' ->> 'id_cartao', '')::INTEGER, nullif(p -> 'importacao' ->> 'id_conta', '')::INTEGER,
          p -> 'importacao' ->> 'competencia')
  RETURNING id_importacao INTO v_imp;
  FOR i IN SELECT * FROM jsonb_array_elements(p -> 'itens') LOOP
    IF EXISTS (SELECT 1 FROM importacao_item WHERE chave_unica = i ->> 'chave') THEN
      v_ignorados := v_ignorados + 1;
      CONTINUE;
    END IF;
    v_compra := NULL; v_lanc := NULL;
    IF i ? 'compra' THEN
      v_compra := criar_compra(i);
    ELSE
      l := i -> 'lancamento';
      INSERT INTO lancamento (tipo, data_lancamento, descricao, valor_centavos, id_categoria, id_conta, forma, pago, origem)
      VALUES (l ->> 'tipo', (l ->> 'data_lancamento')::DATE, l ->> 'descricao', (l ->> 'valor_centavos')::BIGINT,
              nullif(l ->> 'id_categoria', '')::INTEGER, (l ->> 'id_conta')::INTEGER, 'OUTRO', TRUE, 'IMPORT')
      RETURNING id_lancamento INTO v_lanc;
    END IF;
    INSERT INTO importacao_item (id_importacao, chave_unica, id_compra, id_lancamento) VALUES (v_imp, i ->> 'chave', v_compra, v_lanc);
    v_criados := v_criados + 1;
  END LOOP;
  UPDATE importacao SET quantidade_itens = v_criados WHERE id_importacao = v_imp;
  RETURN jsonb_build_object('idImportacao', v_imp, 'criados', v_criados, 'ignorados', v_ignorados);
END $$;

REVOKE EXECUTE ON FUNCTION meu_usuario(), entrar_casa(TEXT), criar_compra(JSONB), antecipar_parcelas(INTEGER, JSONB), importar(JSONB), usuario_atual(), eh_membro() FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION meu_usuario(), entrar_casa(TEXT), criar_compra(JSONB), antecipar_parcelas(INTEGER, JSONB), importar(JSONB), usuario_atual(), eh_membro() TO authenticated;
`,n=`-- Parcelados fora do cartão: carro, empréstimo, carnê, consórcio.
CREATE TABLE financiamento (
  id_financiamento        SERIAL PRIMARY KEY,
  descricao               VARCHAR(80)  NOT NULL,
  id_categoria            INTEGER      REFERENCES categoria(id_categoria),
  id_conta                INTEGER      REFERENCES conta(id_conta),
  dia_vencimento          SMALLINT     NOT NULL CHECK (dia_vencimento BETWEEN 1 AND 31),
  quantidade_parcelas     SMALLINT     NOT NULL CHECK (quantidade_parcelas BETWEEN 1 AND 600),
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  criado_em               TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE TABLE financiamento_parcela (
  id_financiamento_parcela SERIAL PRIMARY KEY,
  id_financiamento        INTEGER      NOT NULL REFERENCES financiamento(id_financiamento) ON DELETE CASCADE,
  numero_parcela          SMALLINT     NOT NULL CHECK (numero_parcela >= 1),
  competencia             CHAR(7)      NOT NULL CHECK (competencia ~ '^\\d{4}-(0[1-9]|1[0-2])$'),
  valor_centavos          BIGINT       NOT NULL CHECK (valor_centavos > 0),
  pago                    BOOLEAN      NOT NULL DEFAULT FALSE,
  -- pago sem data = parcela anterior ao uso do app (não mexe no saldo das contas)
  data_pagamento          DATE,
  valor_pago_centavos     BIGINT       CHECK (valor_pago_centavos > 0),
  id_conta                INTEGER      REFERENCES conta(id_conta),
  antecipada              BOOLEAN      NOT NULL DEFAULT FALSE,
  UNIQUE (id_financiamento, numero_parcela),
  CHECK (pago OR (data_pagamento IS NULL AND valor_pago_centavos IS NULL))
);
CREATE INDEX financiamento_parcela_competencia ON financiamento_parcela (competencia);

ALTER TABLE financiamento         ENABLE ROW LEVEL SECURITY;
ALTER TABLE financiamento_parcela ENABLE ROW LEVEL SECURITY;
CREATE POLICY membro_tudo ON financiamento         FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
CREATE POLICY membro_tudo ON financiamento_parcela FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
REVOKE ALL ON financiamento, financiamento_parcela FROM anon;
REVOKE ALL ON SEQUENCE financiamento_id_financiamento_seq, financiamento_parcela_id_financiamento_parcela_seq FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON financiamento, financiamento_parcela TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE financiamento_id_financiamento_seq, financiamento_parcela_id_financiamento_parcela_seq TO authenticated;

-- p = {financiamento: {...}, parcelas: [{numero, competencia, valor, pago}]}
CREATE FUNCTION criar_financiamento(p JSONB) RETURNS INTEGER
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_id INTEGER;
  f JSONB := p -> 'financiamento';
BEGIN
  IF jsonb_array_length(p -> 'parcelas') <> (f ->> 'quantidade_parcelas')::INTEGER THEN
    RAISE EXCEPTION 'Quantidade de parcelas não confere';
  END IF;
  INSERT INTO financiamento (descricao, id_categoria, id_conta, dia_vencimento, quantidade_parcelas)
  VALUES (f ->> 'descricao', nullif(f ->> 'id_categoria', '')::INTEGER, nullif(f ->> 'id_conta', '')::INTEGER,
          (f ->> 'dia_vencimento')::SMALLINT, (f ->> 'quantidade_parcelas')::SMALLINT)
  RETURNING id_financiamento INTO v_id;
  INSERT INTO financiamento_parcela (id_financiamento, numero_parcela, competencia, valor_centavos, pago)
  SELECT v_id, (x ->> 'numero')::SMALLINT, x ->> 'competencia', (x ->> 'valor')::BIGINT, coalesce((x ->> 'pago')::BOOLEAN, FALSE)
    FROM jsonb_array_elements(p -> 'parcelas') x;
  RETURN v_id;
END $$;

-- Antecipação/quitação: p_parcelas = [{numero, valor_pago}] já calculadas pela regra
CREATE FUNCTION antecipar_financiamento(p_id_financiamento INTEGER, p_data DATE, p_id_conta INTEGER, p_parcelas JSONB) RETURNS VOID
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_n INTEGER;
BEGIN
  UPDATE financiamento_parcela fp
     SET pago = TRUE, data_pagamento = p_data, valor_pago_centavos = (x ->> 'valor_pago')::BIGINT, id_conta = p_id_conta, antecipada = TRUE
    FROM jsonb_array_elements(p_parcelas) x
   WHERE fp.id_financiamento = p_id_financiamento AND fp.numero_parcela = (x ->> 'numero')::SMALLINT AND NOT fp.pago;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  IF v_n <> jsonb_array_length(p_parcelas) THEN RAISE EXCEPTION 'Alguma parcela já estava paga; recarregue a tela'; END IF;
END $$;

REVOKE EXECUTE ON FUNCTION criar_financiamento(JSONB), antecipar_financiamento(INTEGER, DATE, INTEGER, JSONB) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION criar_financiamento(JSONB), antecipar_financiamento(INTEGER, DATE, INTEGER, JSONB) TO authenticated;
`,r=`-- Ao importar uma fatura com compras parceladas antigas, as parcelas anteriores caem em faturas passadas
-- que já foram pagas fora do app. Esta função marca essas faturas como pagas (sem conta: não mexe no saldo).
CREATE FUNCTION quitar_faturas_anteriores(p_id_cartao INTEGER, p_competencia CHAR(7)) RETURNS INTEGER
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_n INTEGER;
BEGIN
  INSERT INTO fatura (id_cartao, competencia, valor_pago_centavos, data_pagamento, id_conta)
  SELECT c.id_cartao, p.competencia, sum(p.valor_centavos),
         (p.competencia || '-01')::DATE + (LEAST(ca.dia_vencimento,
            EXTRACT(DAY FROM ((p.competencia || '-01')::DATE + INTERVAL '1 month' - INTERVAL '1 day'))::INTEGER) - 1),
         NULL
    FROM parcela p
    JOIN compra c  ON c.id_compra = p.id_compra
    JOIN cartao ca ON ca.id_cartao = c.id_cartao
   WHERE c.id_cartao = p_id_cartao AND p.competencia < p_competencia
     AND NOT EXISTS (SELECT 1 FROM fatura f WHERE f.id_cartao = c.id_cartao AND f.competencia = p.competencia)
   GROUP BY c.id_cartao, p.competencia, ca.dia_vencimento
  HAVING sum(p.valor_centavos) > 0;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;
REVOKE EXECUTE ON FUNCTION quitar_faturas_anteriores(INTEGER, CHAR) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION quitar_faturas_anteriores(INTEGER, CHAR) TO authenticated;

-- Acerto do que já foi importado: faturas anteriores à 1ª fatura importada de cada cartão
DO $$
DECLARE r RECORD;
BEGIN
  FOR r IN SELECT id_cartao, min(competencia) AS competencia FROM importacao WHERE id_cartao IS NOT NULL AND competencia IS NOT NULL GROUP BY id_cartao LOOP
    PERFORM quitar_faturas_anteriores(r.id_cartao, r.competencia);
  END LOOP;
END $$;

-- Descrição de compra importada sem o "(Parcela 01 de 02)": o app já mostra a parcela
UPDATE compra
   SET descricao = btrim(regexp_replace(regexp_replace(descricao, '[\\s\\-–]*\\(?\\s*parc(ela)?\\.?\\s*\\d{1,3}\\s*(/|de)\\s*\\d{1,3}\\s*\\)?', '', 'i'), '\\s+', ' ', 'g'))
 WHERE origem = 'IMPORT' AND descricao ~* 'parc(ela)?\\.?\\s*\\d{1,3}\\s*(/|de)\\s*\\d{1,3}'
   AND btrim(regexp_replace(descricao, '[\\s\\-–]*\\(?\\s*parc(ela)?\\.?\\s*\\d{1,3}\\s*(/|de)\\s*\\d{1,3}\\s*\\)?', '', 'i')) <> '';
`,i=`-- Reajuste de fixos (academia, escola, condomínio): novo valor a partir de um mês, com histórico.
CREATE TABLE recorrente_reajuste (
  id_recorrente_reajuste  SERIAL PRIMARY KEY,
  id_recorrente           INTEGER      NOT NULL REFERENCES recorrente(id_recorrente) ON DELETE CASCADE,
  competencia_inicio      CHAR(7)      NOT NULL CHECK (competencia_inicio ~ '^\\d{4}-(0[1-9]|1[0-2])$'),
  valor_centavos          BIGINT       NOT NULL CHECK (valor_centavos >= 0),
  id_usuario              INTEGER      REFERENCES usuario(id_usuario) DEFAULT usuario_atual(),
  criado_em               TIMESTAMPTZ  NOT NULL DEFAULT now(),
  UNIQUE (id_recorrente, competencia_inicio)
);

-- Mês do ano em que o fixo costuma reajustar (1–12): gera alerta para confirmar o valor novo
ALTER TABLE recorrente ADD COLUMN mes_reajuste SMALLINT CHECK (mes_reajuste BETWEEN 1 AND 12);

ALTER TABLE recorrente_reajuste ENABLE ROW LEVEL SECURITY;
CREATE POLICY membro_tudo ON recorrente_reajuste FOR ALL TO authenticated USING (eh_membro()) WITH CHECK (eh_membro());
REVOKE ALL ON recorrente_reajuste FROM anon;
REVOKE ALL ON SEQUENCE recorrente_reajuste_id_recorrente_reajuste_seq FROM anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON recorrente_reajuste TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE recorrente_reajuste_id_recorrente_reajuste_seq TO authenticated;
`,a=`-- Fixo pago sem ação (desconto em folha, débito automático): o mês conta como pago quando chega a data.
ALTER TABLE recorrente ADD COLUMN debito_automatico BOOLEAN NOT NULL DEFAULT FALSE;
-- dia_vencimento passa a ser o N-ésimo dia útil do mês (ex.: 5º dia útil)
ALTER TABLE recorrente ADD COLUMN dia_util BOOLEAN NOT NULL DEFAULT FALSE;
`,o=`-- Desfazer ou mover uma importação (ex.: fatura importada no cartão errado).

-- Faturas "pagas antes do app" (sem conta) de competências anteriores à importada que ficaram sem nenhuma parcela
CREATE FUNCTION limpar_faturas_orfas(p_id_cartao INTEGER, p_competencia CHAR(7)) RETURNS INTEGER
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE v_n INTEGER;
BEGIN
  DELETE FROM fatura f
   WHERE f.id_cartao = p_id_cartao AND f.id_conta IS NULL AND f.competencia < p_competencia
     AND NOT EXISTS (SELECT 1 FROM parcela p JOIN compra c ON c.id_compra = p.id_compra
                      WHERE c.id_cartao = f.id_cartao AND p.competencia = f.competencia);
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RETURN v_n;
END $$;

CREATE FUNCTION desfazer_importacao(p_id_importacao INTEGER) RETURNS JSONB
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_imp importacao;
  v_compras INTEGER; v_lancamentos INTEGER; v_faturas INTEGER := 0;
BEGIN
  SELECT * INTO v_imp FROM importacao WHERE id_importacao = p_id_importacao;
  IF NOT FOUND THEN RAISE EXCEPTION 'Importação não encontrada'; END IF;
  DELETE FROM compra WHERE id_compra IN (SELECT id_compra FROM importacao_item WHERE id_importacao = p_id_importacao AND id_compra IS NOT NULL);
  GET DIAGNOSTICS v_compras = ROW_COUNT;
  DELETE FROM lancamento WHERE id_lancamento IN (SELECT id_lancamento FROM importacao_item WHERE id_importacao = p_id_importacao AND id_lancamento IS NOT NULL);
  GET DIAGNOSTICS v_lancamentos = ROW_COUNT;
  IF v_imp.id_cartao IS NOT NULL AND v_imp.competencia IS NOT NULL THEN
    v_faturas := limpar_faturas_orfas(v_imp.id_cartao, v_imp.competencia);
  END IF;
  DELETE FROM importacao WHERE id_importacao = p_id_importacao;
  RETURN jsonb_build_object('compras', v_compras, 'lancamentos', v_lancamentos, 'faturas', v_faturas);
END $$;

CREATE FUNCTION mover_importacao(p_id_importacao INTEGER, p_id_cartao INTEGER) RETURNS JSONB
  LANGUAGE plpgsql SET search_path = public AS $$
DECLARE
  v_imp importacao;
  v_compras INTEGER;
BEGIN
  SELECT * INTO v_imp FROM importacao WHERE id_importacao = p_id_importacao;
  IF NOT FOUND THEN RAISE EXCEPTION 'Importação não encontrada'; END IF;
  IF v_imp.id_cartao IS NULL THEN RAISE EXCEPTION 'Só fatura de cartão pode ser movida; extrato de conta, desfaça e importe de novo'; END IF;
  IF v_imp.id_cartao = p_id_cartao THEN RAISE EXCEPTION 'A importação já está neste cartão'; END IF;
  IF NOT EXISTS (SELECT 1 FROM cartao WHERE id_cartao = p_id_cartao) THEN RAISE EXCEPTION 'Cartão não encontrado'; END IF;
  IF EXISTS (SELECT 1 FROM importacao_item a JOIN importacao_item b
               ON b.chave_unica = regexp_replace(a.chave_unica, '^CARTAO:\\d+', 'CARTAO:' || p_id_cartao)
              WHERE a.id_importacao = p_id_importacao) THEN
    RAISE EXCEPTION 'Esta fatura já foi importada no cartão de destino: desfaça esta importação em vez de mover';
  END IF;
  UPDATE compra SET id_cartao = p_id_cartao
   WHERE id_compra IN (SELECT id_compra FROM importacao_item WHERE id_importacao = p_id_importacao AND id_compra IS NOT NULL);
  GET DIAGNOSTICS v_compras = ROW_COUNT;
  UPDATE importacao_item SET chave_unica = regexp_replace(chave_unica, '^CARTAO:\\d+', 'CARTAO:' || p_id_cartao)
   WHERE id_importacao = p_id_importacao;
  UPDATE importacao SET id_cartao = p_id_cartao WHERE id_importacao = p_id_importacao;
  PERFORM limpar_faturas_orfas(v_imp.id_cartao, coalesce(v_imp.competencia, '9999-12'));
  IF v_imp.competencia IS NOT NULL THEN PERFORM quitar_faturas_anteriores(p_id_cartao, v_imp.competencia); END IF;
  RETURN jsonb_build_object('compras', v_compras);
END $$;

REVOKE EXECUTE ON FUNCTION limpar_faturas_orfas(INTEGER, CHAR), desfazer_importacao(INTEGER), mover_importacao(INTEGER, INTEGER) FROM PUBLIC, anon;
GRANT  EXECUTE ON FUNCTION limpar_faturas_orfas(INTEGER, CHAR), desfazer_importacao(INTEGER), mover_importacao(INTEGER, INTEGER) TO authenticated;
`,s=`-- Só para testes e para o modo local (PGlite). NÃO rodar no Supabase: lá o schema auth já existe.
-- Simula auth.uid() e auth.jwt() lendo configurações da sessão.
CREATE SCHEMA IF NOT EXISTS auth;
CREATE OR REPLACE FUNCTION auth.uid() RETURNS UUID LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('local.uid', true), '')::UUID
$$;
CREATE OR REPLACE FUNCTION auth.jwt() RETURNS JSONB LANGUAGE sql STABLE AS $$
  SELECT jsonb_build_object('email', nullif(current_setting('local.email', true), ''))
$$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'anon') THEN CREATE ROLE anon; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'authenticated') THEN CREATE ROLE authenticated; END IF;
END $$;
GRANT USAGE ON SCHEMA auth TO authenticated, anon;
GRANT USAGE ON SCHEMA public TO authenticated, anon;
`,c=[{nome:`001_estrutura.sql`,sql:e},{nome:`002_seguranca.sql`,sql:t},{nome:`003_financiamento.sql`,sql:n},{nome:`004_faturas_anteriores.sql`,sql:r},{nome:`005_reajuste.sql`,sql:i},{nome:`006_debito_automatico.sql`,sql:a},{nome:`007_desfazer_importacao.sql`,sql:o}],l=s;export{l as AUTH_SIMULADO,c as MIGRACOES};