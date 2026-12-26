# Folha DTF

Editor de folhas para impressão DTF que roda inteiro no navegador. As imagens não saem do aparelho.

- `index.html`, `css/`, `js/`: o site. São arquivos estáticos, sem etapa de build.
- `js/core.js`: medidas, encaixe, remoção de fundo e geração do PNG.
- `js/app.js`: a tela. `js/store.js`: gravação local. `js/samples.js`: artes de exemplo.

## Rodar

    npm start      # abre em http://localhost:8080
    npm test

## Publicar

Aponte qualquer hospedagem de arquivos estáticos para esta pasta, sem comando de build. O site precisa de HTTPS ou localhost.

## Limites atuais

- A remoção de fundo serve para fundo liso. Fotos precisam de um modelo de IA, ainda não incluído.
- Aceita PNG, JPG e WebP. Imagens acima de 16 megapixels são reduzidas.
- A camada de branco não é gerada; o PNG sai transparente.
- A folha fica salva só no navegador em que foi feita.
