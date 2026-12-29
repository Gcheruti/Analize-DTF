# Folha DTF

Editor de folhas para impressão DTF que roda inteiro no navegador. As imagens não saem do aparelho.

- `index.html`, `css/`, `js/`: o site. São arquivos estáticos, sem etapa de build.
- `js/core.js`: análise da arte, medidas, encaixe, remoção de fundo e geração do PNG.
- `js/auto.js`: preparo automático, que escolhe os ajustes conforme a imagem.
- `js/finish.js`: técnicas de acabamento (moldura, borda rasgada, desgaste e respiros).
- `js/tee.js`: a arte sobre a camiseta. As imagens de `img/` foram geradas para este projeto, em um modelo 3D próprio.
- `js/formats.js`: arquivos de saída (PSD, PDF, TIFF, ZIP, JPG).
- `js/app.js`: a tela. `js/analyze-worker.js`: roda a análise fora da tela principal. `js/lens.js`: a arte de perto, com problemas marcados. `js/store.js`: gravação local. `js/samples.js`: artes de exemplo.

## Versão atual e beta

- A raiz é a versão atual. A pasta `beta/` é uma cópia completa e independente do site, no ar em `/beta/`.
- Toda novidade entra só em `beta/`. A raiz muda apenas para corrigir um defeito sério ou quando o beta é promovido.
- O beta grava a folha em um espaço próprio do navegador. Na primeira vez, ele copia a folha da versão atual e nunca escreve nela.
- Quando o beta estiver aprovado, `npm run promover` troca a versão atual por ele. Marque antes a versão que sai: `git tag atual-AAAA-MM-DD`.
- `beta/js/shell.js`: menus, painéis e atalhos do layout novo. Os ícones são do Lucide (licença ISC em `beta/img/LICENSE-lucide.txt`).

### Retoque da arte (beta)

- `beta/js/retouch.js`: pincel, borracha, carimbo, recuperação, desfoques, corte e seleções, só sobre pixels e com testes.
- `beta/js/artview.js`: a tela da arte aberta para retoque.
- Cada retoque é guardado como instrução (`ops` em `beta/js/app.js`) e refeito sobre o original. Por isso dá para esconder ou apagar um sem perder os outros.
- `beta/js/objects.js`: textos, formas e imagens dentro da arte. Também são itens de `ops`, então continuam editáveis. `objpanel.js` são os painéis deles.
- `beta/js/fonts.js`: fontes livres em `beta/fonts/` (licenças em `LICENCAS.txt`) e as que a pessoa envia, guardadas só no navegador dela.
- `beta/js/pen.js`: geometria da caneta. A máscara de cada objeto fica em `op.mask`, em frações da caixa dele, para acompanhar quando ele muda de lugar ou tamanho.
- `beta/js/warp.js`: deformações. As curvas foram traduzidas do PhotoCraft (MIT, aviso em `beta/licenses/photocraft-MIT.txt`; não apagar).
- `art.pad` é o espaço acrescentado em volta do original quando a tela da arte cresce.
- A ordem é: fundo, cor vazada e cores; retoques; semitransparência, traços e contorno; retícula e acabamentos.

## Rodar

    npm start      # abre em http://localhost:8080
    npm test

## Publicar

Aponte qualquer hospedagem de arquivos estáticos para esta pasta, sem comando de build. O site precisa de HTTPS ou localhost.

## Limites atuais

- As receitas em `js/auto.js` são pontos de partida; para criar outra, some um item em `RECIPES` e uma opção em `index.html`.
- A remoção de fundo serve para fundo liso. Fotos precisam de um modelo de IA, ainda não incluído.
- Aceita PNG, JPG e WebP. Imagens acima de 16 megapixels são reduzidas.
- A camada de branco não é gerada; os arquivos saem transparentes, e o programa da impressora (RIP) cria o branco.
- CDR é um formato fechado da Corel. O PDF abre no CorelDRAW e pode ser salvo como CDR lá.
- Folhas com mais de 2,54 m saem em PSB, o PSD para arquivos grandes.
- A folha fica salva só no navegador em que foi feita.
