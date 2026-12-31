---
title: Política de Privacidade
lang: pt-BR
---

# Política de Privacidade

_Última atualização: 30 de dezembro de 2026_ · [English version](privacy.md)

O Lyceum é um aplicativo de leitura para Windows, Linux e Android desenvolvido por Higino Neto ("nós"). Esta política explica quais dados o Lyceum trata, para onde eles vão e quais escolhas você tem.

**Em resumo:** seus livros, sua biblioteca, suas notas e seu progresso de leitura ficam no seu dispositivo. O Lyceum não tem anúncios, não tem análise de uso nem rastreamento, e nunca vendemos seus dados. Os dados só saem do seu dispositivo nos recursos descritos abaixo.

## 1. Dados guardados apenas no seu dispositivo

Os itens a seguir ficam no banco de dados local e nas pastas do Lyceum no seu computador ou celular, e nunca são enviados para nós, a menos que você ative um recurso de sincronização descrito na seção 2:

- seus arquivos de livros, capas e as pastas que você vincula;
- metadados da biblioteca (títulos, autores, séries, notas e status de leitura);
- posição de leitura, destaques, anotações e o caderno;
- vocabulário e progresso no aprendizado de idiomas;
- registros (logs) do aplicativo, gravados localmente para ajudar a diagnosticar problemas e nunca enviados.

Desinstalar o Lyceum e apagar a pasta de dados do aplicativo remove esses dados.

## 2. Conta Lyceum (opcional)

Você pode criar uma conta com seu e-mail, ou entrando com Google ou GitHub quando essa opção estiver disponível, para usar estatísticas de leitura, amigos e sincronização entre dispositivos. Os dados da conta ficam no [Supabase](https://supabase.com), nosso provedor de hospedagem, protegidos de forma que cada usuário só acessa os próprios registros. Com uma conta, o Lyceum guarda:

- **Conta:** endereço de e-mail, apelido e foto de perfil opcional. Se você entrar com Google ou GitHub, recebemos desse serviço seu nome, e-mail e foto de perfil, usados apenas para criar a sua conta e fazer o login.
- **Sessões de leitura:** título do livro, páginas, tempo lido, data e categoria.
- **Backup da biblioteca:** metadados dos livros (como título, autor, nome e caminho do arquivo, tamanho, número de páginas, progresso, avaliação e anotações), para restaurá-los em outra instalação.
- **Amigos:** pedidos de amizade e amizades. Amigos aceitos podem ver seu apelido, perfil e estatísticas de leitura.
- **Sincronização entre dispositivos:** livros que você envia explicitamente para seus outros dispositivos e o seu vocabulário, guardados numa área privada que só a sua conta acessa. Os livros são removidos depois de recebidos, ou após 14 dias na fila. Se você ligar o envio de livros entre os seus dispositivos, a conta também guarda a lista deles: o nome (que você pode mudar), o tipo, o sistema, a versão do aplicativo, os formatos que abrem, quando cada um foi visto pela última vez e a lista dos livros de cada um (título, autor, nome do arquivo, formato, tamanho, número de páginas e data), para você poder trazê-los de outro dispositivo. O botão que mostra os seus livros aos outros dispositivos, nos ajustes de dispositivos, desliga essa lista e a apaga da conta. Sair da conta, desligar o recurso ou escolher "Esquecer" tira o dispositivo e a lista de livros dele.

## 3. Serviços do Google (opcionais)

Alguns recursos permitem conectar uma conta Google. Eles ficam desligados até você entrar neles, e você pode desconectar a qualquer momento nas configurações do Lyceum ou em [myaccount.google.com/permissions](https://myaccount.google.com/permissions).

- **Enviar para o Kindle por e-mail** usa o escopo `gmail.send` apenas para enviar o livro escolhido ao endereço Kindle que você informar. O Lyceum não lê, não lista e não apaga seus e-mails.
- **Google Drive** usa apenas o escopo `drive.file`. O Lyceum vê somente os arquivos que você escolher no seletor de arquivos do próprio Google, que ele pode baixar para a sua biblioteca, e a pasta de backup que ele cria para salvar e restaurar a sua biblioteca Lyceum. Ele não consegue ver nem alterar mais nada no seu Drive.

**Armazenamento e proteção.** Os tokens de acesso desses dois recursos e o endereço da conta conectada ficam apenas no seu dispositivo. Os tokens são criptografados pelo armazenamento seguro do sistema operacional; quando ele não está disponível, ficam só na memória até você fechar o Lyceum. Toda a comunicação com o Google usa HTTPS.

**Compartilhamento.** Arquivos e e-mails trafegam diretamente entre o seu dispositivo e o Google; eles não passam pelos servidores do Lyceum. Não vendemos nem compartilhamos dados de usuários do Google com ninguém, e não os usamos para nenhum outro fim, incluindo publicidade ou treinamento de modelos de IA.

**Retenção e exclusão.** O Lyceum guarda o token de acesso até você desconectar. Ao desconectar, o token é apagado do seu dispositivo e o acesso do Lyceum é revogado no Google. Os livros baixados continuam na sua biblioteca, e a pasta de backup continua no seu Drive, até você apagá-los. O login na conta Lyceum com o Google é tratado na seção 2, e esses dados são excluídos junto com a conta, como descrito na seção 5.

O uso e a transferência de informações recebidas das APIs do Google pelo Lyceum seguem a [Política de Dados do Usuário dos Serviços de API do Google](https://developers.google.com/terms/api-services-user-data-policy), incluindo os requisitos de Uso Limitado.

## 4. Outros serviços online

O Lyceum só acessa estes serviços quando você usa o recurso correspondente:

| Recurso | Serviço | Dados enviados |
| --- | --- | --- |
| Busca de metadados e capas | Open Library, Google Books, Apple Books, Library of Congress, Bibliothèque nationale de France, Deutsche Nationalbibliothek, Internet Archive, Wikidata, BrasilAPI | Título, autor ou ISBN pesquisado, e o ISBN do livro |
| Tradução (painel do Google Tradutor, ligado por padrão) | Google Tradutor | A palavra ou frase traduzida |
| Tradução online (se escolhida) | MyMemory (Translated) | A palavra ou frase traduzida |
| Dicionário de inglês | dictionaryapi.dev | A palavra consultada |
| Download de dicionários | FreeDict, GitHub | Uma requisição de download, sem dados pessoais |
| Leitor web | O site que você abrir | Uma requisição comum a esse site |
| Verificação de atualizações | GitHub | Uma consulta pela versão mais recente |

Esses serviços têm suas próprias políticas de privacidade.

## 5. Suas escolhas e direitos

- Você pode usar a biblioteca, o leitor, o conversor e a transferência para o Kindle sem conta.
- Você pode excluir sua conta e todos os dados guardados nela pelo aplicativo Android, na tela da conta. Também pode nos pedir a exclusão, ou uma cópia dos seus dados: envie um e-mail para **higino.dev@gmail.com** a partir do endereço da conta. Atendemos os pedidos em até 30 dias, conforme a LGPD.
- Você pode remover a conexão com o Google a qualquer momento, como descrito na seção 3.

## 6. Segurança

As conexões com nossos servidores usam HTTPS, e o acesso ao banco de dados é restrito por usuário. Para relatar problemas de segurança, siga nossa [política de segurança](https://github.com/Higino-Neto/Lyceum/blob/main/SECURITY.md).

## 7. Crianças

O Lyceum não é direcionado a crianças menores de 13 anos, e não coletamos conscientemente dados pessoais delas.

## 8. Alterações

Atualizaremos esta página quando as práticas de dados do Lyceum mudarem e indicaremos mudanças importantes nas notas de versão do aplicativo.

## Contato

Higino Neto · **higino.dev@gmail.com** · [github.com/Higino-Neto/Lyceum](https://github.com/Higino-Neto/Lyceum)
