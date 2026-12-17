/* Nova interface translations. Page content, user data and AI replies are never translated here. */
(() => {
  const languages = ['en', 'fr', 'es', 'de', 'ja', 'pt'];
  // English | French | Spanish | German | Japanese | Portuguese
  const rows = `
General|Général|General|Allgemein|一般|Geral
Appearance|Apparence|Apariencia|Darstellung|外観|Aparência
New Tab Page|Nouvel onglet|Página de nueva pestaña|Neue-Tab-Seite|新しいタブページ|Página de nova aba
Privacy & Security|Confidentialité et sécurité|Privacidad y seguridad|Datenschutz und Sicherheit|プライバシーとセキュリティ|Privacidade e segurança
Search Engine|Moteur de recherche|Motor de búsqueda|Suchmaschine|検索エンジン|Motor de pesquisa
Downloads|Téléchargements|Descargas|Downloads|ダウンロード|Transferências
Extensions|Extensions|Extensiones|Erweiterungen|拡張機能|Extensões
Sync & Accounts|Synchronisation et comptes|Sincronización y cuentas|Synchronisierung und Konten|同期とアカウント|Sincronização e contas
Passwords|Mots de passe|Contraseñas|Passwörter|パスワード|Palavras-passe
Accessibility|Accessibilité|Accesibilidad|Barrierefreiheit|アクセシビリティ|Acessibilidade
Languages|Langues|Idiomas|Sprachen|言語|Idiomas
Import Browser Data|Importer les données|Importar datos del navegador|Browserdaten importieren|ブラウザーデータのインポート|Importar dados do navegador
Advanced|Avancé|Avanzado|Erweitert|詳細設定|Avançado
AI Assistant|Assistant IA|Asistente de IA|KI-Assistent|AIアシスタント|Assistente de IA
Dev Tools|Outils de développement|Herramientas de desarrollo|Entwicklerwerkzeuge|開発者ツール|Ferramentas de desenvolvimento
Back to Browser|Retour au navigateur|Volver al navegador|Zurück zum Browser|ブラウザーに戻る|Voltar ao navegador
Search settings…|Rechercher un paramètre…|Buscar ajustes…|Einstellungen suchen…|設定を検索…|Pesquisar definições…
Search settings|Rechercher un paramètre|Buscar ajustes|Einstellungen suchen|設定を検索|Pesquisar definições
Settings|Paramètres|Configuración|Einstellungen|設定|Definições
History|Historique|Historial|Verlauf|履歴|Histórico
Bookmarks|Favoris|Marcadores|Lesezeichen|ブックマーク|Favoritos
New Tab|Nouvel onglet|Nueva pestaña|Neuer Tab|新しいタブ|Nova aba
New tab|Nouvel onglet|Nueva pestaña|Neuer Tab|新しいタブ|Nova aba
Back|Retour|Atrás|Zurück|戻る|Voltar
Forward|Avancer|Adelante|Vorwärts|進む|Avançar
Reload|Recharger|Recargar|Neu laden|再読み込み|Recarregar
Home|Accueil|Inicio|Startseite|ホーム|Início
Close|Fermer|Cerrar|Schließen|閉じる|Fechar
Cancel|Annuler|Cancelar|Abbrechen|キャンセル|Cancelar
Save|Enregistrer|Guardar|Speichern|保存|Guardar
Test|Tester|Probar|Testen|テスト|Testar
Clear|Effacer|Borrar|Löschen|消去|Limpar
Delete|Supprimer|Eliminar|Löschen|削除|Eliminar
Reset|Réinitialiser|Restablecer|Zurücksetzen|リセット|Repor
Open|Ouvrir|Abrir|Öffnen|開く|Abrir
Change|Modifier|Cambiar|Ändern|変更|Alterar
Browse…|Parcourir…|Examinar…|Durchsuchen…|参照…|Procurar…
Manage|Gérer|Administrar|Verwalten|管理|Gerir
Import|Importer|Importar|Importieren|インポート|Importar
Sign In|Se connecter|Iniciar sesión|Anmelden|ログイン|Iniciar sessão
Sign in|Se connecter|Iniciar sesión|Anmelden|ログイン|Iniciar sessão
Sign Out|Se déconnecter|Cerrar sesión|Abmelden|ログアウト|Terminar sessão
Continue with Google|Continuer avec Google|Continuar con Google|Mit Google fortfahren|Googleで続行|Continuar com o Google
Email|Adresse e-mail|Correo electrónico|E-Mail|メールアドレス|E-mail
Password|Mot de passe|Contraseña|Passwort|パスワード|Palavra-passe
Not signed in|Non connecté|Sin sesión iniciada|Nicht angemeldet|未ログイン|Sessão não iniciada
On Startup|Au démarrage|Al iniciar|Beim Start|起動時|Ao iniciar
On startup|Au démarrage|Al iniciar|Beim Start|起動時|Ao iniciar
Homepage|Page d’accueil|Página de inicio|Startseite|ホームページ|Página inicial
Show Home Button|Afficher le bouton Accueil|Mostrar botón de inicio|Startseiten-Schaltfläche anzeigen|ホームボタンを表示|Mostrar botão de início
Restore tabs on restart|Restaurer les onglets au redémarrage|Restaurar pestañas al reiniciar|Tabs beim Neustart wiederherstellen|再起動時にタブを復元|Restaurar abas ao reiniciar
Smooth scrolling|Défilement fluide|Desplazamiento suave|Sanftes Scrollen|スムーズスクロール|Deslocamento suave
Spell check|Vérification orthographique|Revisión ortográfica|Rechtschreibprüfung|スペルチェック|Verificação ortográfica
Default zoom|Zoom par défaut|Zoom predeterminado|Standardzoom|既定のズーム|Zoom predefinido
Show images|Afficher les images|Mostrar imágenes|Bilder anzeigen|画像を表示|Mostrar imagens
Theme|Thème|Tema|Design|テーマ|Tema
Accent Colour|Couleur d’accentuation|Color de acento|Akzentfarbe|アクセントカラー|Cor de destaque
Tab Layout|Disposition des onglets|Diseño de pestañas|Tab-Anordnung|タブの配置|Disposição das abas
Font Size|Taille de police|Tamaño de letra|Schriftgröße|フォントサイズ|Tamanho da letra
Bookmarks Bar|Barre des favoris|Barra de marcadores|Lesezeichenleiste|ブックマークバー|Barra de favoritos
Vertical Tabs|Onglets verticaux|Pestañas verticales|Vertikale Tabs|縦型タブ|Abas verticais
Custom CSS|CSS personnalisé|CSS personalizado|Benutzerdefiniertes CSS|カスタムCSS|CSS personalizado
UI Corner Radius|Arrondi des coins|Radio de las esquinas|Eckenradius|角の丸み|Raio dos cantos
Glass Effect|Effet de verre|Efecto de cristal|Glaseffekt|ガラス効果|Efeito de vidro
Compact Mode|Mode compact|Modo compacto|Kompaktmodus|コンパクトモード|Modo compacto
Background Style|Style d’arrière-plan|Estilo de fondo|Hintergrundstil|背景スタイル|Estilo do fundo
Quick Notes Widget|Bloc-notes rapide|Notas rápidas|Schnellnotizen|クイックメモ|Notas rápidas
News & Weather Widget|Actualités et météo|Noticias y tiempo|Nachrichten und Wetter|ニュースと天気|Notícias e meteorologia
Popular Sites|Sites populaires|Sitios populares|Beliebte Websites|よく使うサイト|Sites populares
Quick Links|Liens rapides|Enlaces rápidos|Schnellzugriffe|クイックリンク|Ligações rápidas
Block Trackers|Bloquer les traqueurs|Bloquear rastreadores|Tracker blockieren|トラッカーをブロック|Bloquear rastreadores
Do Not Track|Ne pas me pister|No rastrear|Nicht verfolgen|追跡拒否|Não rastrear
Fingerprint Protection|Protection contre le pistage numérique|Protección de huella digital|Fingerabdruckschutz|フィンガープリント保護|Proteção de impressão digital
Cookie Policy|Politique des cookies|Política de cookies|Cookie-Richtlinie|Cookieポリシー|Política de cookies
HTTPS-Only Mode|Mode HTTPS uniquement|Modo solo HTTPS|Nur-HTTPS-Modus|HTTPS専用モード|Modo apenas HTTPS
Global Privacy Control|Contrôle global de confidentialité|Control global de privacidad|Globale Datenschutzkontrolle|グローバルプライバシー制御|Controlo global de privacidade
DNS over HTTPS|DNS sur HTTPS|DNS sobre HTTPS|DNS über HTTPS|DNS over HTTPS|DNS sobre HTTPS
Cookie Manager|Gestionnaire de cookies|Administrador de cookies|Cookie-Verwaltung|Cookie管理|Gestor de cookies
Site Permissions|Autorisations des sites|Permisos de sitios|Website-Berechtigungen|サイトの権限|Permissões dos sites
Clear Browsing Data|Effacer les données de navigation|Borrar datos de navegación|Browserdaten löschen|閲覧データを消去|Limpar dados de navegação
Adblocker|Bloqueur de publicités|Bloqueador de anuncios|Werbeblocker|広告ブロッカー|Bloqueador de anúncios
Block ads, trackers and annoyances natively with Nova Shield|Bloquez nativement les publicités, traqueurs et nuisances avec Nova Shield|Bloquea anuncios, rastreadores y molestias de forma nativa con Nova Shield|Blockiert Werbung, Tracker und Belästigungen nativ mit Nova Shield|Nova Shieldで広告、トラッカー、迷惑要素をネイティブにブロックします|Bloqueia anúncios, rastreadores e incómodos nativamente com o Nova Shield
Element Picker|Sélecteur d’élément|Selector de elementos|Elementauswahl|要素ピッカー|Seletor de elementos
Hide an element on the current site by clicking it|Masquez un élément sur le site actuel en cliquant dessus|Oculta un elemento del sitio actual haciendo clic en él|Blendet ein Element auf der aktuellen Website per Klick aus|現在のサイトの要素をクリックして非表示にします|Oculta um elemento no site atual clicando nele
Picked elements|Éléments sélectionnés|Elementos seleccionados|Ausgewählte Elemente|選択した要素|Elementos selecionados
Element picker rules saved for the current site|Règles du sélecteur enregistrées pour le site actuel|Reglas del selector guardadas para el sitio actual|Regeln der Elementauswahl für die aktuelle Website|現在のサイトに保存されている要素ピッカールール|Regras do seletor guardadas para o site atual
Filter Lists|Listes de filtres|Listas de filtros|Filterlisten|フィルターリスト|Listas de filtros
Built-in and custom lists, applied in the order shown|Listes intégrées et personnalisées, appliquées dans l’ordre affiché|Listas integradas y personalizadas, aplicadas en el orden mostrado|Integrierte und benutzerdefinierte Listen, in der angezeigten Reihenfolge angewendet|組み込みリストとカスタムリストを表示順に適用します|Listas integradas e personalizadas, aplicadas na ordem apresentada
Add filter list|Ajouter une liste de filtres|Añadir lista de filtros|Filterliste hinzufügen|フィルターリストを追加|Adicionar lista de filtros
HTTPS URL of an Adblock Plus or uBlock filter list|URL HTTPS d’une liste de filtres Adblock Plus ou uBlock|URL HTTPS de una lista de filtros de Adblock Plus o uBlock|HTTPS-URL einer Adblock-Plus- oder uBlock-Filterliste|Adblock PlusまたはuBlockフィルターリストのHTTPS URL|URL HTTPS de uma lista de filtros Adblock Plus ou uBlock
Custom network rules|Règles réseau personnalisées|Reglas de red personalizadas|Benutzerdefinierte Netzwerkregeln|カスタムネットワークルール|Regras de rede personalizadas
One rule per line. Custom rules always win over site modes and filter lists.|Une règle par ligne. Les règles personnalisées priment toujours sur les modes de site et les listes de filtres.|Una regla por línea. Las reglas personalizadas siempre tienen prioridad sobre los modos de sitio y las listas de filtros.|Eine Regel pro Zeile. Benutzerdefinierte Regeln haben immer Vorrang vor Website-Modi und Filterlisten.|1行に1つのルール。カスタムルールはサイトモードやフィルターリストより常に優先されます。|Uma regra por linha. As regras personalizadas têm sempre prioridade sobre os modos de site e as listas de filtros.
Custom cosmetic rules|Règles cosmétiques personnalisées|Reglas cosméticas personalizadas|Benutzerdefinierte kosmetische Regeln|カスタムコスメティックルール|Regras cosméticas personalizadas
One selector per line. Hide matching elements on this site or all sites.|Un sélecteur par ligne. Masquez les éléments correspondants sur ce site ou sur tous les sites.|Un selector por línea. Oculta los elementos coincidentes en este sitio o en todos los sitios.|Ein Selektor pro Zeile. Blendet passende Elemente auf dieser oder allen Websites aus.|1行に1つのセレクター。このサイトまたはすべてのサイトで一致する要素を非表示にします。|Um seletor por linha. Oculta elementos correspondentes neste site ou em todos os sites.
Default Search Engine|Moteur de recherche par défaut|Buscador predeterminado|Standardsuchmaschine|既定の検索エンジン|Motor de pesquisa predefinido
Show Suggestions|Afficher les suggestions|Mostrar sugerencias|Vorschläge anzeigen|候補を表示|Mostrar sugestões
Download Location|Dossier de téléchargement|Ubicación de descargas|Downloadordner|ダウンロード先|Pasta de transferências
Ask Where to Save|Demander où enregistrer|Preguntar dónde guardar|Speicherort erfragen|保存先を毎回確認|Perguntar onde guardar
Auto-Open DevTools|Ouvrir automatiquement les outils|Abrir herramientas automáticamente|Entwicklerwerkzeuge automatisch öffnen|開発者ツールを自動表示|Abrir ferramentas automaticamente
DevTools Layout|Disposition des outils|Diseño de herramientas|Werkzeuganordnung|開発者ツールの配置|Disposição das ferramentas
Network Throttle|Limitation réseau|Limitación de red|Netzwerkdrosselung|ネットワーク速度制限|Limitação de rede
Debug Overlay|Superposition de débogage|Capa de depuración|Debug-Anzeige|デバッグ表示|Sobreposição de depuração
Open DevTools Now|Ouvrir les outils maintenant|Abrir herramientas ahora|Entwicklerwerkzeuge jetzt öffnen|開発者ツールを開く|Abrir ferramentas agora
Hardware Acceleration|Accélération matérielle|Aceleración de hardware|Hardwarebeschleunigung|ハードウェアアクセラレーション|Aceleração de hardware
Memory Saver|Économiseur de mémoire|Ahorro de memoria|Speichersparmodus|メモリセーバー|Poupança de memória
Energy Saver|Économiseur d’énergie|Ahorro de energía|Energiesparmodus|省エネモード|Poupança de energia
Reset Nova|Réinitialiser Nova|Restablecer Nova|Nova zurücksetzen|Novaをリセット|Repor o Nova
Enable AI Assistant|Activer l’assistant IA|Activar asistente de IA|KI-Assistent aktivieren|AIアシスタントを有効化|Ativar assistente de IA
Default Model|Modèle par défaut|Modelo predeterminado|Standardmodell|既定のモデル|Modelo predefinido
Include Page Context|Inclure le contexte de la page|Incluir contexto de la página|Seitenkontext einbeziehen|ページの情報を含める|Incluir contexto da página
Groq API Key|Clé API Groq|Clave API de Groq|Groq-API-Schlüssel|Groq APIキー|Chave API Groq
Clear all AI keys|Effacer toutes les clés IA|Borrar todas las claves de IA|Alle KI-Schlüssel löschen|すべてのAIキーを削除|Limpar todas as chaves de IA
Model ID|Identifiant du modèle|ID del modelo|Modell-ID|モデルID|ID do modelo
Offer to save passwords|Proposer d’enregistrer les mots de passe|Ofrecer guardar contraseñas|Speichern von Passwörtern anbieten|パスワード保存を提案|Oferecer guardar palavras-passe
Auto sign-in|Connexion automatique|Inicio de sesión automático|Automatisch anmelden|自動ログイン|Início de sessão automático
Check passwords for breaches|Vérifier les fuites de mots de passe|Comprobar contraseñas filtradas|Passwörter auf Datenlecks prüfen|パスワード漏えいを確認|Verificar fugas de palavras-passe
Saved Passwords|Mots de passe enregistrés|Contraseñas guardadas|Gespeicherte Passwörter|保存したパスワード|Palavras-passe guardadas
No passwords saved yet|Aucun mot de passe enregistré|No hay contraseñas guardadas|Noch keine Passwörter gespeichert|保存したパスワードはありません|Ainda não há palavras-passe guardadas
Page Zoom|Zoom des pages|Zoom de página|Seitenzoom|ページズーム|Zoom da página
Show focus highlights|Afficher le focus|Mostrar indicadores de foco|Fokusmarkierungen anzeigen|フォーカスを強調表示|Mostrar realce do foco
Reduce animations|Réduire les animations|Reducir animaciones|Animationen reduzieren|アニメーションを減らす|Reduzir animações
Read Aloud speed|Vitesse de lecture vocale|Velocidad de lectura en voz alta|Vorlesegeschwindigkeit|読み上げ速度|Velocidade de leitura em voz alta
Browser Language|Langue du navigateur|Idioma del navegador|Browsersprache|ブラウザーの言語|Idioma do navegador
Offer page translation|Proposer la traduction des pages|Ofrecer traducción de páginas|Seitenübersetzung anbieten|ページの翻訳を提案|Oferecer tradução de páginas
Import from Chrome|Importer depuis Chrome|Importar desde Chrome|Aus Chrome importieren|Chromeからインポート|Importar do Chrome
Import from Edge|Importer depuis Edge|Importar desde Edge|Aus Edge importieren|Edgeからインポート|Importar do Edge
Import from HTML file|Importer un fichier HTML|Importar archivo HTML|Aus HTML-Datei importieren|HTMLファイルからインポート|Importar ficheiro HTML
Startup, homepage, and home button settings.|Paramètres de démarrage, de page d’accueil et du bouton Accueil.|Ajustes de inicio, página de inicio y botón de inicio.|Einstellungen für Start, Startseite und Startseiten-Schaltfläche.|起動、ホームページ、ホームボタンの設定。|Definições de arranque, página inicial e botão de início.
What to show when Nova opens|Contenu affiché à l’ouverture de Nova|Qué mostrar al abrir Nova|Anzeige beim Öffnen von Nova|Nova起動時に表示する内容|O que mostrar ao abrir o Nova
Used when startup is set to Homepage|Utilisée si le démarrage est réglé sur Page d’accueil|Se usa al iniciar con la página de inicio|Wird beim Start mit der Startseite verwendet|起動時にホームページを選んだ場合に使用|Usada ao iniciar com a página inicial
Display home button in the toolbar|Afficher le bouton Accueil dans la barre d’outils|Mostrar el botón de inicio en la barra|Startseiten-Schaltfläche in der Symbolleiste anzeigen|ツールバーにホームボタンを表示|Mostrar o botão de início na barra
Re-open tabs from previous session|Rouvrir les onglets de la session précédente|Reabrir pestañas de la sesión anterior|Tabs der letzten Sitzung erneut öffnen|前回のセッションのタブを開く|Reabrir abas da sessão anterior
Enable smooth page scrolling|Activer le défilement fluide|Activar desplazamiento suave|Sanftes Scrollen aktivieren|スムーズスクロールを有効化|Ativar deslocamento suave
Check spelling in text fields|Vérifier l’orthographe dans les champs de texte|Revisar ortografía en los campos|Rechtschreibung in Textfeldern prüfen|テキスト欄のスペルを確認|Verificar ortografia nos campos de texto
Default page zoom level|Niveau de zoom par défaut|Nivel de zoom predeterminado|Standardzoom für Seiten|ページの既定のズーム倍率|Nível de zoom predefinido
Load and display images on pages|Charger et afficher les images des pages|Cargar y mostrar imágenes en las páginas|Bilder auf Seiten laden und anzeigen|ページの画像を読み込んで表示|Carregar e mostrar imagens nas páginas
Enable JavaScript on all pages|Activer JavaScript sur toutes les pages|Activar JavaScript en todas las páginas|JavaScript auf allen Seiten aktivieren|すべてのページでJavaScriptを有効化|Ativar JavaScript em todas as páginas
Language and spell check settings.|Paramètres de langue et d’orthographe.|Ajustes de idioma y ortografía.|Sprach- und Rechtschreibeinstellungen.|言語とスペルチェックの設定。|Definições de idioma e ortografia.
Language used for browser menus and dialogs|Langue des menus et boîtes de dialogue du navigateur|Idioma de los menús y cuadros de diálogo|Sprache für Browsermenüs und Dialoge|ブラウザーのメニューとダイアログの言語|Idioma dos menus e diálogos do navegador
Highlight misspelled words in text fields|Souligner les fautes dans les champs de texte|Resaltar errores ortográficos en los campos|Rechtschreibfehler in Textfeldern hervorheben|テキスト欄のスペルミスを強調|Realçar erros ortográficos nos campos de texto
Ask to translate pages in foreign languages|Proposer de traduire les pages en langue étrangère|Ofrecer traducir páginas en otros idiomas|Übersetzung fremdsprachiger Seiten anbieten|外国語のページの翻訳を提案|Oferecer traduzir páginas noutros idiomas
Theme, colours, font size, and layout options.|Thème, couleurs, taille de police et disposition.|Tema, colores, tamaño de letra y diseño.|Design, Farben, Schriftgröße und Layout.|テーマ、色、フォントサイズ、レイアウトの設定。|Tema, cores, tamanho da letra e disposição.
Customise what appears on every new tab.|Personnaliser le contenu des nouveaux onglets.|Personalizar cada nueva pestaña.|Inhalt neuer Tabs anpassen.|新しいタブの表示内容をカスタマイズ。|Personalizar o conteúdo de cada nova aba.
Control how Nova handles tracking, cookies, and your data.|Gérer le pistage, les cookies et vos données.|Controlar rastreo, cookies y tus datos.|Tracking, Cookies und Daten verwalten.|トラッキング、Cookie、データの管理。|Controlar rastreio, cookies e dados.
Choose your default search engine and suggestion settings.|Choisir le moteur de recherche et les suggestions.|Elegir buscador y sugerencias.|Standardsuchmaschine und Vorschläge auswählen.|既定の検索エンジンと候補の設定。|Escolher o motor de pesquisa e as sugestões.
Control where files are saved and how downloads are handled.|Gérer l’enregistrement des fichiers et les téléchargements.|Controlar dónde guardar archivos y las descargas.|Speicherort und Downloads verwalten.|ファイルの保存先とダウンロードの設定。|Controlar onde guardar ficheiros e as transferências.
Manage your installed browser extensions.|Gérer les extensions installées.|Administrar las extensiones instaladas.|Installierte Browsererweiterungen verwalten.|インストールした拡張機能を管理。|Gerir as extensões instaladas.
Sign in to sync your bookmarks and history across devices.|Se connecter pour synchroniser favoris et historique.|Inicia sesión para sincronizar marcadores e historial.|Anmelden, um Lesezeichen und Verlauf zu synchronisieren.|ログインしてブックマークと履歴を同期。|Inicie sessão para sincronizar favoritos e histórico.
Sign in with a Nova Account to sync|Se connecter à un compte Nova pour synchroniser|Inicia sesión con Nova para sincronizar|Mit Nova-Konto anmelden und synchronisieren|Novaアカウントでログインして同期|Inicie sessão com uma conta Nova para sincronizar
Manage saved passwords and autofill settings.|Gérer les mots de passe et la saisie automatique.|Administrar contraseñas y autocompletado.|Passwörter und automatisches Ausfüllen verwalten.|保存したパスワードと自動入力の設定。|Gerir palavras-passe e preenchimento automático.
Make Nova Browser easier to see and use.|Faciliter la lecture et l’utilisation de Nova.|Facilitar la visualización y el uso de Nova.|Nova leichter sehen und bedienen.|Novaを見やすく使いやすくする設定。|Tornar o Nova mais fácil de ver e utilizar.
Performance and reset options.|Options de performances et de réinitialisation.|Opciones de rendimiento y restablecimiento.|Leistung und Zurücksetzen.|パフォーマンスとリセットの設定。|Opções de desempenho e reposição.
Bring your bookmarks, history, and passwords from another browser.|Importer favoris, historique et mots de passe d’un autre navigateur.|Importar marcadores, historial y contraseñas de otro navegador.|Lesezeichen, Verlauf und Passwörter aus einem anderen Browser importieren.|他のブラウザーからブックマーク、履歴、パスワードを移行。|Importar favoritos, histórico e palavras-passe de outro navegador.
Dark|Sombre|Oscuro|Dunkel|ダーク|Escuro
Light|Clair|Claro|Hell|ライト|Claro
System|Système|Sistema|System|システム|Sistema
Horizontal|Horizontal|Horizontal|Horizontal|横型|Horizontal
Vertical|Vertical|Vertical|Vertikal|縦型|Vertical
Small|Petite|Pequeño|Klein|小|Pequeno
Medium|Moyenne|Mediano|Mittel|中|Médio
Large|Grande|Grande|Groß|大|Grande
Open New Tab|Ouvrir un nouvel onglet|Abrir nueva pestaña|Neuen Tab öffnen|新しいタブを開く|Abrir nova aba
Open Homepage|Ouvrir la page d’accueil|Abrir página de inicio|Startseite öffnen|ホームページを開く|Abrir página inicial
Continue where you left off|Reprendre la session précédente|Continuar donde lo dejaste|Letzte Sitzung fortsetzen|前回の続きから開始|Continuar de onde ficou
Find in Page|Rechercher dans la page|Buscar en la página|Auf Seite suchen|ページ内検索|Localizar na página
Privacy Dashboard|Tableau de confidentialité|Panel de privacidad|Datenschutzübersicht|プライバシーダッシュボード|Painel de privacidade
Collections|Collections|Colecciones|Sammlungen|コレクション|Coleções
Read Aloud|Lire à voix haute|Leer en voz alta|Vorlesen|読み上げ|Ler em voz alta
Reader Mode|Mode lecture|Modo lectura|Lesemodus|リーダーモード|Modo de leitura
Split Screen|Écran partagé|Pantalla dividida|Geteilter Bildschirm|画面分割|Ecrã dividido
Screenshot|Capture d’écran|Captura de pantalla|Bildschirmfoto|スクリーンショット|Captura de ecrã
Developer Tools|Outils de développement|Herramientas de desarrollo|Entwicklerwerkzeuge|開発者ツール|Ferramentas de desenvolvimento
Print|Imprimer|Imprimir|Drucken|印刷|Imprimir
Save Page As…|Enregistrer la page sous…|Guardar página como…|Seite speichern unter…|名前を付けてページを保存…|Guardar página como…
Send|Envoyer|Enviar|Senden|送信|Enviar
Ask anything… (Enter to send, Shift+Enter for newline)|Posez une question… (Entrée pour envoyer)|Pregunta algo… (Intro para enviar)|Frage stellen… (Enter zum Senden)|質問を入力…（Enterで送信）|Faça uma pergunta… (Enter para enviar)
Sign in to Puter|Se connecter à Puter|Iniciar sesión en Puter|Bei Puter anmelden|Puterにログイン|Iniciar sessão no Puter
Search with {engine} or enter URL…|Rechercher avec {engine} ou saisir une URL…|Buscar con {engine} o escribir URL…|Mit {engine} suchen oder URL eingeben…|{engine}で検索またはURLを入力…|Pesquisar com {engine} ou introduzir URL…
GENERAL|GÉNÉRAL|GENERAL|ALLGEMEIN|一般|GERAL
PRIVACY & SECURITY|CONFIDENTIALITÉ ET SÉCURITÉ|PRIVACIDAD Y SEGURIDAD|DATENSCHUTZ UND SICHERHEIT|プライバシーとセキュリティ|PRIVACIDADE E SEGURANÇA
FILES & TOOLS|FICHIERS ET OUTILS|ARCHIVOS Y HERRAMIENTAS|DATEIEN UND WERKZEUGE|ファイルとツール|FICHEIROS E FERRAMENTAS
ACCOUNT|COMPTE|CUENTA|KONTO|アカウント|CONTA
SYSTEM|SYSTÈME|SISTEMA|SYSTEM|システム|SISTEMA
On startup|Au démarrage|Al iniciar|Beim Start|起動時|Ao iniciar
ON STARTUP|AU DÉMARRAGE|AL INICIAR|BEIM START|起動時|AO INICIAR
BEHAVIOUR|COMPORTEMENT|COMPORTAMIENTO|VERHALTEN|動作|COMPORTAMENTO
Overall colour scheme|Palette générale|Esquema de colores|Allgemeines Farbschema|全体の配色|Esquema geral de cores
Highlights and active states|Éléments actifs et accentués|Elementos resaltados y activos|Hervorhebungen und aktive Zustände|強調表示とアクティブ状態|Destaques e estados ativos
How tabs are displayed|Affichage des onglets|Cómo se muestran las pestañas|Darstellung der Tabs|タブの表示方法|Como as abas são apresentadas
Base font size for browser UI|Taille de police de l’interface|Tamaño de letra de la interfaz|Grundschriftgröße der Oberfläche|ブラウザーの基本文字サイズ|Tamanho base da letra da interface
Show bookmarks bar below the toolbar|Afficher les favoris sous la barre d’outils|Mostrar marcadores bajo la barra de herramientas|Lesezeichen unter der Symbolleiste anzeigen|ツールバーの下にブックマークを表示|Mostrar favoritos por baixo da barra de ferramentas
Move the tab bar to the left side for easier navigation|Déplacer les onglets à gauche pour faciliter la navigation|Mover las pestañas a la izquierda para navegar mejor|Tableiste zur einfacheren Navigation nach links verschieben|タブを左側に配置して操作しやすくする|Mover as abas para a esquerda para facilitar a navegação
Inject custom styles into the browser UI|Appliquer des styles personnalisés à l’interface|Aplicar estilos personalizados a la interfaz|Eigene Stile auf die Oberfläche anwenden|ブラウザーの表示に独自のスタイルを適用|Aplicar estilos personalizados à interface
Roundness of UI elements|Arrondi des éléments de l’interface|Redondeo de los elementos de la interfaz|Rundung der Oberflächenelemente|画面上の要素の角の丸み|Arredondamento dos elementos da interface
Frosted glass on panels and menus|Verre dépoli sur les panneaux et menus|Cristal esmerilado en paneles y menús|Milchglaseffekt für Bereiche und Menüs|パネルやメニューのすりガラス効果|Efeito de vidro fosco em painéis e menus
Reduce padding and spacing throughout the UI|Réduire les marges et les espacements|Reducir márgenes y espacios de la interfaz|Abstände in der Oberfläche reduzieren|画面内の余白と間隔を減らす|Reduzir margens e espaçamento na interface
The NTP background preset|Arrière-plan des nouveaux onglets|Fondo de las nuevas pestañas|Hintergrund neuer Tabs|新しいタブの背景設定|Fundo das novas abas
Show the notes pad on new tab|Afficher les notes sur les nouveaux onglets|Mostrar notas en nuevas pestañas|Notizblock in neuen Tabs anzeigen|新しいタブにメモ帳を表示|Mostrar notas nas novas abas
Show weather and news on new tab|Afficher la météo et les actualités|Mostrar el tiempo y las noticias|Wetter und Nachrichten anzeigen|新しいタブに天気とニュースを表示|Mostrar meteorologia e notícias nas novas abas
Show top sites grid on new tab|Afficher les sites les plus consultés|Mostrar los sitios más visitados|Meistbesuchte Websites in neuen Tabs anzeigen|新しいタブによく使うサイトを表示|Mostrar sites mais visitados nas novas abas
Show category shortcuts row|Afficher les raccourcis par catégorie|Mostrar accesos directos por categoría|Kategorie-Schnellzugriffe anzeigen|カテゴリ別ショートカットを表示|Mostrar atalhos por categoria
Nova Shield blocks ads and trackers|Nova Shield bloque les publicités et les traqueurs|Nova Shield bloquea anuncios y rastreadores|Nova Shield blockiert Werbung und Tracker|Nova Shieldが広告とトラッカーをブロック|O Nova Shield bloqueia anúncios e rastreadores
Send DNT header with every request|Envoyer l’en-tête DNT à chaque requête|Enviar la cabecera DNT en cada solicitud|DNT-Header bei jeder Anfrage senden|すべてのリクエストでDNTヘッダーを送信|Enviar o cabeçalho DNT em cada pedido
Randomise browser fingerprint data|Randomiser l’empreinte du navigateur|Aleatorizar la huella del navegador|Browser-Fingerabdruck zufällig ändern|ブラウザーの識別情報をランダム化|Aleatorizar a impressão digital do navegador
How third-party cookies are handled|Traitement des cookies tiers|Cómo gestionar las cookies de terceros|Umgang mit Drittanbieter-Cookies|サードパーティCookieの取り扱い|Como tratar cookies de terceiros
Automatically upgrade HTTP sites to HTTPS|Passer automatiquement les sites HTTP en HTTPS|Actualizar automáticamente sitios HTTP a HTTPS|HTTP-Websites automatisch auf HTTPS umstellen|HTTPサイトを自動的にHTTPSへ切り替え|Atualizar automaticamente sites HTTP para HTTPS
Send Sec-GPC: 1 header to opt out of data sale|Envoyer Sec-GPC: 1 pour refuser la vente de données|Enviar Sec-GPC: 1 para rechazar la venta de datos|Mit Sec-GPC: 1 dem Datenverkauf widersprechen|Sec-GPC: 1でデータ販売の拒否を通知|Enviar Sec-GPC: 1 para recusar a venda de dados
Encrypt DNS queries to prevent snooping|Chiffrer les requêtes DNS contre l’espionnage|Cifrar consultas DNS para evitar espionaje|DNS-Anfragen zum Schutz vor Überwachung verschlüsseln|DNS問い合わせを暗号化して盗聴を防止|Cifrar consultas DNS para evitar vigilância
View and delete cookies for any site|Consulter et supprimer les cookies des sites|Ver y eliminar cookies de cualquier sitio|Cookies aller Websites anzeigen und löschen|各サイトのCookieを表示して削除|Ver e eliminar cookies de qualquer site
Manage camera, mic, location per site|Gérer caméra, micro et localisation par site|Gestionar cámara, micrófono y ubicación por sitio|Kamera, Mikrofon und Standort je Website verwalten|サイトごとのカメラ、マイク、位置情報の権限|Gerir câmara, microfone e localização por site
Delete history, cache, and cookies|Supprimer l’historique, le cache et les cookies|Eliminar historial, caché y cookies|Verlauf, Cache und Cookies löschen|履歴、キャッシュ、Cookieを削除|Eliminar histórico, cache e cookies
Used for address bar searches|Utilisé pour les recherches dans la barre d’adresse|Se usa en las búsquedas de la barra de direcciones|Für Suchen über die Adressleiste verwendet|アドレスバーからの検索に使用|Usado para pesquisas na barra de endereços
Display search suggestions as you type|Afficher les suggestions pendant la saisie|Mostrar sugerencias al escribir|Suchvorschläge während der Eingabe anzeigen|入力中に検索候補を表示|Mostrar sugestões de pesquisa enquanto escreve
Where files are saved by default|Dossier d’enregistrement par défaut|Dónde se guardan los archivos de forma predeterminada|Standard-Speicherort für Dateien|ファイルの既定の保存先|Onde os ficheiros são guardados por predefinição
Prompt for location before each download|Demander le dossier avant chaque téléchargement|Preguntar ubicación antes de cada descarga|Vor jedem Download nach dem Speicherort fragen|ダウンロードごとに保存先を確認|Perguntar a pasta antes de cada transferência
Developer options, DevTools layout, and debugging settings.|Options de développement, disposition et débogage.|Opciones de desarrollo, diseño y depuración.|Entwickleroptionen, Werkzeuglayout und Debug-Einstellungen.|開発者向けオプション、ツール配置、デバッグの設定。|Opções de desenvolvimento, disposição e depuração.
Automatically open developer tools for each new tab|Ouvrir les outils pour chaque nouvel onglet|Abrir herramientas en cada nueva pestaña|Entwicklerwerkzeuge für jeden neuen Tab öffnen|新しいタブごとに開発者ツールを開く|Abrir ferramentas em cada nova aba
Default docking position|Position d’ancrage par défaut|Posición de acoplamiento predeterminada|Standard-Andockposition|既定のドッキング位置|Posição de ancoragem predefinida
Simulate slow network connections for testing|Simuler un réseau lent pour les tests|Simular conexiones lentas para pruebas|Langsame Netzwerkverbindungen für Tests simulieren|テスト用に低速回線を再現|Simular ligações lentas para testes
Show element outlines and rendering info|Afficher les contours et les informations de rendu|Mostrar contornos e información de renderizado|Elementrahmen und Renderinformationen anzeigen|要素の枠線と描画情報を表示|Mostrar contornos e informações de apresentação
Open developer tools for the active tab|Ouvrir les outils pour l’onglet actif|Abrir herramientas de la pestaña activa|Entwicklerwerkzeuge für den aktiven Tab öffnen|現在のタブの開発者ツールを開く|Abrir ferramentas para a aba ativa
Use GPU for smoother rendering (restart required)|Utiliser le GPU pour un affichage fluide (redémarrage requis)|Usar GPU para mayor fluidez (requiere reinicio)|GPU für flüssigere Darstellung nutzen (Neustart erforderlich)|GPUを使って滑らかに描画（再起動が必要）|Usar GPU para maior fluidez (requer reinício)
Sleep inactive tabs after 30 min to free RAM|Mettre en veille les onglets inactifs après 30 min|Suspender pestañas inactivas tras 30 min para liberar RAM|Inaktive Tabs nach 30 Minuten in Ruhezustand versetzen|30分使われていないタブを休止してメモリを解放|Suspender abas inativas após 30 min para libertar RAM
Reduce background activity to extend battery life|Réduire l’activité en arrière-plan pour économiser la batterie|Reducir actividad en segundo plano para ahorrar batería|Hintergrundaktivität für längere Akkulaufzeit reduzieren|バックグラウンド動作を減らしてバッテリーを節約|Reduzir atividade em segundo plano para poupar bateria
Restore all settings to factory defaults|Restaurer les paramètres d’origine|Restaurar todos los ajustes de fábrica|Alle Einstellungen auf Werkseinstellungen zurücksetzen|すべての設定を初期状態に戻す|Restaurar todas as definições de fábrica
Configure Nova's built-in AI. Keys are stored locally on this device only — never sent anywhere except directly to the provider.|Configurer l’IA de Nova. Les clés sont stockées sur cet appareil et envoyées uniquement au fournisseur.|Configura la IA de Nova. Las claves se guardan en este dispositivo y solo se envían al proveedor.|Nova-KI konfigurieren. Schlüssel werden lokal gespeichert und nur an den Anbieter gesendet.|NovaのAIを設定。キーはこの端末に保存され、プロバイダーにのみ送信されます。|Configure a IA do Nova. As chaves ficam neste dispositivo e são enviadas apenas ao fornecedor.
Show "Ask Nova" button and sidebar AI panel|Afficher le bouton Ask Nova et le panneau IA|Mostrar el botón Ask Nova y el panel de IA|Ask-Nova-Schaltfläche und KI-Seitenbereich anzeigen|Ask NovaボタンとAIサイドパネルを表示|Mostrar o botão Ask Nova e o painel de IA
Which AI to use when you click "Ask Nova"|IA utilisée avec le bouton Ask Nova|IA que se usa al pulsar Ask Nova|KI für die Ask-Nova-Schaltfläche|Ask Novaで使用するAI|IA usada ao clicar em Ask Nova
Send page title and URL with every message|Envoyer le titre et l’URL avec chaque message|Enviar título y URL de la página con cada mensaje|Seitentitel und URL mit jeder Nachricht senden|メッセージごとにページのタイトルとURLを送信|Enviar título e URL da página com cada mensagem
Let Nova AI control tabs|Autoriser Nova AI à contrôler les onglets|Permitir que Nova AI controle las pestañas|Nova AI darf Tabs steuern|Nova AI によるタブ操作を許可|Permitir que a Nova AI controle as abas
Saved passwords are encrypted on this device with your master password (Argon2id/scrypt + AES-256-GCM). Nova can't read them without it.|Les mots de passe enregistrés sont chiffrés sur cet appareil avec votre mot de passe principal (Argon2id/scrypt + AES-256-GCM). Nova ne peut pas les lire sans lui.|Las contraseñas guardadas se cifran en este dispositivo con tu contraseña maestra (Argon2id/scrypt + AES-256-GCM). Nova no puede leerlas sin ella.|Gespeicherte Passwörter werden auf diesem Gerät mit deinem Master-Passwort verschlüsselt (Argon2id/scrypt + AES-256-GCM). Ohne es kann Nova sie nicht lesen.|保存したパスワードはマスターパスワードでこのデバイス上に暗号化されます（Argon2id/scrypt + AES-256-GCM）。Nova はマスターパスワードなしでは読み取れません。|As senhas salvas são criptografadas neste dispositivo com sua senha mestra (Argon2id/scrypt + AES-256-GCM). A Nova não consegue lê-las sem ela.
Password vault|Coffre de mots de passe|Bóveda de contraseñas|Passwort-Tresor|パスワード保管庫|Cofre de senhas
Checking…|Vérification…|Comprobando…|Wird geprüft…|確認中…|Verificando…
Auto-fill|Saisie automatique|Autocompletar|Automatisch ausfüllen|自動入力|Preenchimento automático
Fill the sign-in form automatically when a site has exactly one saved account (never submits it)|Remplir le formulaire de connexion automatiquement quand un site a un seul compte enregistré (sans jamais l’envoyer)|Rellenar el formulario de inicio de sesión automáticamente cuando un sitio tiene una sola cuenta guardada (nunca lo envía)|Anmeldeformular automatisch ausfüllen, wenn für eine Website genau ein Konto gespeichert ist (wird nie abgeschickt)|保存済みアカウントが 1 つだけのサイトではログインフォームを自動入力します（送信はしません）|Preencher o formulário de login automaticamente quando um site tem exatamente uma conta salva (nunca o envia)
Auto-lock|Verrouillage automatique|Bloqueo automático|Automatische Sperre|自動ロック|Bloqueio automático
Lock the vault after this much inactivity (it also locks when the computer locks or sleeps)|Verrouiller le coffre après cette durée d’inactivité (il se verrouille aussi quand l’ordinateur se verrouille ou se met en veille)|Bloquear la bóveda tras este tiempo de inactividad (también se bloquea cuando el equipo se bloquea o suspende)|Tresor nach dieser Inaktivitätsdauer sperren (er sperrt auch, wenn der Computer gesperrt wird oder in den Ruhezustand geht)|この時間操作がないと保管庫をロックします（PC のロックやスリープ時にもロックされます）|Bloquear o cofre após este tempo de inatividade (também bloqueia quando o computador bloqueia ou suspende)
Checks Have I Been Pwned. Only the first 5 characters of each password's SHA-1 hash are sent, never the password.|Vérifie Have I Been Pwned. Seuls les 5 premiers caractères du hachage SHA-1 de chaque mot de passe sont envoyés, jamais le mot de passe.|Consulta Have I Been Pwned. Solo se envían los 5 primeros caracteres del hash SHA-1 de cada contraseña, nunca la contraseña.|Prüft Have I Been Pwned. Es werden nur die ersten 5 Zeichen des SHA-1-Hashes jedes Passworts gesendet, nie das Passwort.|Have I Been Pwned で確認します。送信するのは各パスワードの SHA-1 ハッシュの先頭 5 文字だけで、パスワード自体は送信しません。|Consulta o Have I Been Pwned. Só os 5 primeiros caracteres do hash SHA-1 de cada senha são enviados, nunca a senha.
The assistant can click, type and scroll in your tabs after you approve its plan. It never types passwords or payment details, and asks again before submitting anything|L’assistant peut cliquer, saisir et faire défiler vos onglets après votre accord sur son plan. Il ne saisit jamais de mot de passe ni de données de paiement, et redemande avant tout envoi|El asistente puede hacer clic, escribir y desplazarse en tus pestañas cuando apruebas su plan. Nunca escribe contraseñas ni datos de pago, y vuelve a preguntar antes de enviar algo|Der Assistent kann nach deiner Freigabe seines Plans in Tabs klicken, tippen und scrollen. Er gibt nie Passwörter oder Zahlungsdaten ein und fragt vor dem Absenden erneut|プランを承認すると、アシスタントがタブ内でクリック、入力、スクロールを行います。パスワードや支払い情報は入力せず、送信前には再度確認します|O assistente pode clicar, digitar e rolar nas suas abas depois que você aprova o plano. Nunca digita senhas nem dados de pagamento e pergunta de novo antes de enviar algo
Live session|Session Live|Sesión Live|Live-Sitzung|ライブセッション|Sessão Live
Browse together|Naviguer ensemble|Navegar juntos|Gemeinsam surfen|一緒にブラウズ|Navegar juntos
Start a session|Démarrer une session|Iniciar una sesión|Sitzung starten|セッションを開始|Iniciar uma sessão
Join with a code|Rejoindre avec un code|Unirse con un código|Mit Code beitreten|コードで参加|Entrar com um código
Session name|Nom de la session|Nombre de la sesión|Sitzungsname|セッション名|Nome da sessão
Start|Démarrer|Iniciar|Starten|開始|Iniciar
Join|Rejoindre|Unirse|Beitreten|参加|Entrar
Sign in|Se connecter|Iniciar sesión|Anmelden|ログイン|Entrar
Copy|Copier|Copiar|Kopieren|コピー|Copiar
Code copied|Code copié|Código copiado|Code kopiert|コードをコピーしました|Código copiado
People here|Personnes présentes|Personas aquí|Anwesende|参加者|Pessoas aqui
Host|Hôte|Anfitrión|Gastgeber|ホスト|Anfitrião
Leave session|Quitter la session|Salir de la sesión|Sitzung verlassen|セッションから退出|Sair da sessão
End session for everyone|Terminer la session pour tous|Terminar la sesión para todos|Sitzung für alle beenden|全員のセッションを終了|Encerrar a sessão para todos
Follow me|Me suivre|Seguirme|Mir folgen|自分に追従|Seguir-me
Free|Libre|Libre|Frei|自由|Livre
Follow host|Suivre l’hôte|Seguir al anfitrión|Gastgeber folgen|ホストに追従|Seguir o anfitrião
Free browsing|Navigation libre|Navegación libre|Freies Surfen|自由にブラウズ|Navegação livre
Chat|Discussion|Chat|Chat|チャット|Chat
Message everyone|Écrire à tous|Escribir a todos|Nachricht an alle|全員にメッセージ|Mensagem para todos
No messages yet|Aucun message pour l’instant|Aún no hay mensajes|Noch keine Nachrichten|まだメッセージはありません|Ainda não há mensagens
Nova AI is controlling this tab|Nova AI contrôle cet onglet|Nova AI está controlando esta pestaña|Nova AI steuert diesen Tab|Nova AI がこのタブを操作中|A Nova AI está controlando esta aba
Stop|Arrêter|Detener|Stopp|停止|Parar
Allow and run|Autoriser et lancer|Permitir y ejecutar|Erlauben und ausführen|許可して実行|Permitir e executar
Cancel|Annuler|Cancelar|Abbrechen|キャンセル|Cancelar
Allow this step?|Autoriser cette étape ?|¿Permitir este paso?|Diesen Schritt erlauben?|このステップを許可しますか？|Permitir esta etapa?
Allow|Autoriser|Permitir|Erlauben|許可|Permitir
Tell Nova AI what to do in this tab|Dites à Nova AI quoi faire dans cet onglet|Dile a Nova AI qué hacer en esta pestaña|Sag Nova AI, was es in diesem Tab tun soll|このタブで Nova AI にしてほしいことを入力|Diga à Nova AI o que fazer nesta aba
200+ models — one key|Plus de 200 modèles avec une clé|Más de 200 modelos con una clave|Über 200 Modelle mit einem Schlüssel|1つのキーで200以上のモデル|Mais de 200 modelos com uma chave
API key and a model ID from your Together account are required|Clé API et identifiant de modèle Together requis|Se requieren clave API e ID de modelo de Together|API-Schlüssel und Modell-ID Ihres Together-Kontos erforderlich|TogetherのAPIキーとモデルIDが必要|São necessários chave API e ID do modelo da sua conta Together
A Groq API key is required to send messages|Une clé API Groq est nécessaire pour envoyer des messages|Se requiere una clave API de Groq para enviar mensajes|Zum Senden ist ein Groq-API-Schlüssel erforderlich|メッセージ送信にはGroq APIキーが必要|É necessária uma chave API Groq para enviar mensagens
Remove all stored API keys from this device|Supprimer toutes les clés API de cet appareil|Eliminar todas las claves API de este dispositivo|Alle gespeicherten API-Schlüssel von diesem Gerät entfernen|この端末の保存済みAPIキーをすべて削除|Remover todas as chaves API guardadas neste dispositivo
Nova will ask to save passwords when you sign in|Nova proposera d’enregistrer les mots de passe à la connexion|Nova ofrecerá guardar contraseñas al iniciar sesión|Nova bietet beim Anmelden das Speichern von Passwörtern an|ログイン時にパスワードの保存を確認|O Nova pergunta se pretende guardar palavras-passe ao iniciar sessão
Automatically sign in using saved credentials|Se connecter automatiquement avec les identifiants enregistrés|Iniciar sesión automáticamente con las credenciales guardadas|Mit gespeicherten Zugangsdaten automatisch anmelden|保存した認証情報で自動ログイン|Iniciar sessão automaticamente com credenciais guardadas
Alert you if saved passwords are found in data leaks|Alerter si des mots de passe apparaissent dans une fuite|Avisar si tus contraseñas aparecen en filtraciones|Bei Datenlecks mit gespeicherten Passwörtern warnen|保存したパスワードが漏えいした場合に通知|Alertar se as palavras-passe guardadas aparecerem em fugas de dados
Default zoom level for all pages|Zoom par défaut pour toutes les pages|Zoom predeterminado para todas las páginas|Standardzoom für alle Seiten|すべてのページの既定のズーム|Zoom predefinido para todas as páginas
Highlight focused elements with a visible ring|Entourer les éléments sélectionnés d’un anneau|Resaltar elementos enfocados con un anillo|Fokussierte Elemente mit einem Ring hervorheben|フォーカス中の要素を枠線で強調|Realçar elementos focados com um contorno
Minimize motion effects in the browser UI|Limiter les effets de mouvement de l’interface|Minimizar efectos de movimiento en la interfaz|Bewegungseffekte in der Oberfläche minimieren|ブラウザーの動きの効果を最小限にする|Minimizar efeitos de movimento na interface
Default speaking rate for Read Aloud|Vitesse de lecture vocale par défaut|Velocidad predeterminada de lectura en voz alta|Standardgeschwindigkeit beim Vorlesen|読み上げ機能の既定の速度|Velocidade predefinida de leitura em voz alta
Bookmarks, history, and passwords from Google Chrome|Favoris, historique et mots de passe de Google Chrome|Marcadores, historial y contraseñas de Google Chrome|Lesezeichen, Verlauf und Passwörter aus Google Chrome|Google Chromeのブックマーク、履歴、パスワード|Favoritos, histórico e palavras-passe do Google Chrome
Bookmarks, history, and passwords from Microsoft Edge|Favoris, historique et mots de passe de Microsoft Edge|Marcadores, historial y contraseñas de Microsoft Edge|Lesezeichen, Verlauf und Passwörter aus Microsoft Edge|Microsoft Edgeのブックマーク、履歴、パスワード|Favoritos, histórico e palavras-passe do Microsoft Edge
Import bookmarks from an exported HTML file|Importer les favoris depuis un fichier HTML|Importar marcadores desde un archivo HTML|Lesezeichen aus einer HTML-Datei importieren|書き出したHTMLファイルからブックマークをインポート|Importar favoritos de um ficheiro HTML exportado
Provider API keys — Puter uses account sign-in instead|Clés API des fournisseurs — Puter utilise la connexion au compte|Claves API de proveedores — Puter usa inicio de sesión|API-Schlüssel der Anbieter — Puter nutzt die Kontoanmeldung|プロバイダーのAPIキー — Puterはアカウントでログイン|Chaves API dos fornecedores — Puter usa início de sessão
AI apps (MCP)|Applications d’IA (MCP)|Aplicaciones de IA (MCP)|KI-Apps (MCP)|AI アプリ（MCP）|Aplicações de IA (MCP)
Let AI apps control Nova|Autoriser les applications d’IA à contrôler Nova|Permitir que las aplicaciones de IA controlen Nova|KI-Apps dürfen Nova steuern|AI アプリによる Nova の操作を許可|Permitir que aplicações de IA controlem o Nova
Claude Code, Claude Desktop and other MCP apps on this computer can use your tabs. Private windows stay hidden from them|Claude Code, Claude Desktop et les autres applications MCP de cet ordinateur peuvent utiliser vos onglets. Les fenêtres privées leur restent cachées|Claude Code, Claude Desktop y otras aplicaciones MCP de este equipo pueden usar tus pestañas. Las ventanas privadas quedan ocultas para ellas|Claude Code, Claude Desktop und andere MCP-Apps auf diesem Computer können Ihre Tabs verwenden. Private Fenster bleiben für sie unsichtbar|このコンピューター上の Claude Code、Claude Desktop などの MCP アプリがタブを使用できます。プライベートウィンドウは見えません|O Claude Code, o Claude Desktop e outras aplicações MCP deste computador podem usar os seus separadores. As janelas privadas ficam ocultas
Local port|Port local|Puerto local|Lokaler Port|ローカルポート|Porta local
AI apps connect to 127.0.0.1 on this port. Nothing outside this computer can reach it|Les applications d’IA se connectent à 127.0.0.1 sur ce port. Rien en dehors de cet ordinateur ne peut l’atteindre|Las aplicaciones de IA se conectan a 127.0.0.1 en este puerto. Nada fuera de este equipo puede acceder|KI-Apps verbinden sich über diesen Port mit 127.0.0.1. Von außerhalb dieses Computers ist er nicht erreichbar|AI アプリはこのポートで 127.0.0.1 に接続します。このコンピューターの外部からは接続できません|As aplicações de IA ligam-se a 127.0.0.1 nesta porta. Nada fora deste computador a consegue alcançar
Connected apps|Applications connectées|Aplicaciones conectadas|Verbundene Apps|接続済みのアプリ|Aplicações ligadas
Each app gets its own key. Remove an app to cut it off at once|Chaque application reçoit sa propre clé. Retirez une application pour la couper immédiatement|Cada aplicación recibe su propia clave. Quita una aplicación para desconectarla al instante|Jede App erhält einen eigenen Schlüssel. Entfernen Sie eine App, um sie sofort zu trennen|アプリごとに専用のキーが発行されます。アプリを削除すると直ちに切断されます|Cada aplicação recebe a sua própria chave. Remova uma aplicação para a desligar de imediato
Connect an app|Connecter une application|Conectar una aplicación|App verbinden|アプリを接続|Ligar uma aplicação
Read pages and tabs|Lire les pages et les onglets|Leer páginas y pestañas|Seiten und Tabs lesen|ページとタブの読み取り|Ler páginas e separadores
Page text, links, screenshots and your list of tabs|Texte des pages, liens, captures d’écran et liste de vos onglets|Texto de las páginas, enlaces, capturas y tu lista de pestañas|Seitentext, Links, Screenshots und Ihre Tab-Liste|ページのテキスト、リンク、スクリーンショット、タブの一覧|Texto das páginas, ligações, capturas de ecrã e a sua lista de separadores
Click, type and navigate|Cliquer, saisir et naviguer|Hacer clic, escribir y navegar|Klicken, tippen und navigieren|クリック、入力、移動|Clicar, escrever e navegar
Use pages the way you would. Ask lasts 5 minutes per site|Utiliser les pages comme vous le feriez. « Demander » vaut 5 minutes par site|Usar las páginas como lo harías tú. «Preguntar» dura 5 minutos por sitio|Seiten so nutzen, wie Sie es tun würden. „Fragen“ gilt 5 Minuten pro Website|あなたと同じようにページを操作します。「確認」は 1 サイトにつき 5 分間有効です|Usar as páginas como o faria. «Perguntar» dura 5 minutos por site
Buy, send, post or delete|Acheter, envoyer, publier ou supprimer|Comprar, enviar, publicar o eliminar|Kaufen, senden, veröffentlichen oder löschen|購入、送信、投稿、削除|Comprar, enviar, publicar ou eliminar
Clicks and form submits that may have consequences. Ask is asked every time|Clics et envois de formulaires qui peuvent avoir des conséquences. « Demander » demande à chaque fois|Clics y envíos de formularios que pueden tener consecuencias. «Preguntar» pregunta cada vez|Klicks und Formularübermittlungen mit möglichen Folgen. „Fragen“ fragt jedes Mal|影響を伴う可能性のあるクリックやフォーム送信。「確認」は毎回確認します|Cliques e envios de formulários que podem ter consequências. «Perguntar» pergunta sempre
Upload files and grant permissions|Envoyer des fichiers et accorder des autorisations|Subir archivos y conceder permisos|Dateien hochladen und Berechtigungen erteilen|ファイルのアップロードと許可の付与|Carregar ficheiros e conceder permissões
For tools coming in a later version of Nova|Pour des outils prévus dans une prochaine version de Nova|Para herramientas que llegarán en una versión posterior de Nova|Für Werkzeuge in einer späteren Nova-Version|今後のバージョンの Nova で追加されるツール向け|Para ferramentas que chegarão numa versão futura do Nova
Read cookies, storage and history|Lire les cookies, le stockage et l’historique|Leer cookies, almacenamiento e historial|Cookies, Speicher und Verlauf lesen|Cookie、ストレージ、履歴の読み取り|Ler cookies, armazenamento e histórico
Run scripts and change settings|Exécuter des scripts et modifier les paramètres|Ejecutar scripts y cambiar la configuración|Skripte ausführen und Einstellungen ändern|スクリプトの実行と設定の変更|Executar scripts e alterar definições
Activity log|Journal d’activité|Registro de actividad|Aktivitätsprotokoll|アクティビティログ|Registo de atividade
Every AI app action is recorded on this computer only, with typed text hidden|Chaque action des applications d’IA est enregistrée uniquement sur cet ordinateur, sans le texte saisi|Cada acción de las aplicaciones de IA se registra solo en este equipo, sin el texto escrito|Jede Aktion von KI-Apps wird nur auf diesem Computer protokolliert, eingegebener Text ausgeblendet|AI アプリの操作はすべてこのコンピューターにのみ記録され、入力したテキストは隠されます|Cada ação das aplicações de IA é registada apenas neste computador, sem o texto escrito
Ask|Demander|Preguntar|Fragen|確認|Perguntar
AI control is paused|Le contrôle par l’IA est en pause|El control por IA está en pausa|KI-Steuerung pausiert|AI による操作は一時停止中です|O controlo por IA está em pausa
Resume|Reprendre|Reanudar|Fortsetzen|再開|Retomar
{app} is controlling Nova|{app} contrôle Nova|{app} está controlando Nova|{app} steuert Nova|{app} が Nova を操作しています|{app} está a controlar o Nova
Off|Désactivé|Desactivado|Aus|オフ|Desligado
Last used {when}|Dernière utilisation : {when}|Último uso: {when}|Zuletzt verwendet: {when}|最終使用: {when}|Última utilização: {when}
Never used|Jamais utilisée|Nunca usada|Nie verwendet|未使用|Nunca utilizada
No app connected yet|Aucune application connectée|Ninguna aplicación conectada|Noch keine App verbunden|接続済みのアプリはありません|Nenhuma aplicação ligada
{app} is connected. Copy its key now: Nova will not show it again.|{app} est connectée. Copiez sa clé maintenant : Nova ne l’affichera plus.|{app} está conectada. Copia su clave ahora: Nova no volverá a mostrarla.|{app} ist verbunden. Kopieren Sie den Schlüssel jetzt: Nova zeigt ihn nicht erneut an.|{app} を接続しました。今すぐキーをコピーしてください。Nova では再表示されません。|{app} está ligada. Copie a chave agora: o Nova não a voltará a mostrar.
For Claude Code, run:|Pour Claude Code, exécutez :|Para Claude Code, ejecuta:|Für Claude Code ausführen:|Claude Code の場合は次を実行します:|Para o Claude Code, execute:
Other apps: address {url}, header Authorization: Bearer and this key|Autres applications : adresse {url}, en-tête Authorization: Bearer et cette clé|Otras aplicaciones: dirección {url}, encabezado Authorization: Bearer y esta clave|Andere Apps: Adresse {url}, Header Authorization: Bearer und dieser Schlüssel|その他のアプリ: アドレス {url}、ヘッダー Authorization: Bearer とこのキー|Outras aplicações: endereço {url}, cabeçalho Authorization: Bearer e esta chave
Recent AI app activity|Activité récente des applications d’IA|Actividad reciente de las aplicaciones de IA|Letzte Aktivität von KI-Apps|最近の AI アプリのアクティビティ|Atividade recente das aplicações de IA
Nothing yet|Rien pour l’instant|Nada todavía|Noch nichts|まだありません|Ainda nada
Choose a port between 1025 and 65535|Choisissez un port entre 1025 et 65535|Elige un puerto entre 1025 y 65535|Wählen Sie einen Port zwischen 1025 und 65535|1025 から 65535 のポートを選んでください|Escolha uma porta entre 1025 e 65535
Block|Bloquer|Bloquear|Blockieren|ブロック|Bloquear
Copied|Copié|Copiado|Kopiert|コピーしました|Copiado
Done|Terminé|Listo|Fertig|完了|Concluído
Remove|Retirer|Quitar|Entfernen|削除|Remover
Let AI apps on the web use Nova|Autoriser les applications d’IA sur le web à utiliser Nova|Permitir que las aplicaciones de IA en la web usen Nova|KI-Apps im Web dürfen Nova verwenden|ウェブ上の AI アプリに Nova の使用を許可|Permitir que aplicações de IA na web usem o Nova
Claude on the web and on your phone reach this Nova through Nova's relay, with your Nova account. You approve each app here first. Pages pass through the relay and are never stored|Claude sur le web et sur votre téléphone accède à ce Nova via le relais de Nova, avec votre compte Nova. Vous approuvez d’abord chaque application ici. Les pages transitent par le relais et n’y sont jamais conservées|Claude en la web y en tu teléfono acceden a este Nova a través del relé de Nova, con tu cuenta de Nova. Primero apruebas cada aplicación aquí. Las páginas pasan por el relé y nunca se guardan|Claude im Web und auf Ihrem Telefon erreicht dieses Nova über das Nova-Relay, mit Ihrem Nova-Konto. Sie genehmigen jede App zuerst hier. Seiten laufen über das Relay und werden nie gespeichert|ウェブ版とスマートフォン版の Claude は、Nova アカウントを使い Nova のリレー経由でこの Nova に接続します。各アプリはまずここで承認します。ページはリレーを通過するだけで保存されません|O Claude na web e no telemóvel chega a este Nova através do relé do Nova, com a sua conta Nova. Aprova primeiro cada aplicação aqui. As páginas passam pelo relé e nunca são guardadas
Web apps|Applications web|Aplicaciones web|Web-Apps|ウェブアプリ|Aplicações web
Apps you approved in Nova. Remove one to cut it off at once|Applications que vous avez approuvées dans Nova. Retirez-en une pour la couper immédiatement|Aplicaciones que aprobaste en Nova. Quita una para cortarle el acceso al instante|Apps, die Sie in Nova genehmigt haben. Entfernen Sie eine, um sie sofort zu trennen|Nova で承認したアプリ。削除するとすぐに切断されます|Aplicações que aprovou no Nova. Remova uma para a desligar de imediato
In Claude, open Settings → Connectors → Add custom connector and use this address:|Dans Claude, ouvrez Paramètres → Connecteurs → Ajouter un connecteur personnalisé et utilisez cette adresse :|En Claude, abre Configuración → Conectores → Añadir conector personalizado y usa esta dirección:|Öffnen Sie in Claude Einstellungen → Konnektoren → Benutzerdefinierten Konnektor hinzufügen und verwenden Sie diese Adresse:|Claude で［設定］→［コネクタ］→［カスタムコネクタを追加］を開き、このアドレスを使用します:|No Claude, abra Definições → Conectores → Adicionar conector personalizado e use este endereço:
Sign in to your Nova account (Settings → Sync & Accounts) to use this|Connectez-vous à votre compte Nova (Paramètres → Synchronisation et comptes) pour l’utiliser|Inicia sesión en tu cuenta de Nova (Configuración → Sincronización y cuentas) para usarlo|Melden Sie sich bei Ihrem Nova-Konto an (Einstellungen → Synchronisierung und Konten), um dies zu nutzen|使用するには Nova アカウントにサインインしてください（設定 → 同期とアカウント）|Inicie sessão na sua conta Nova (Definições → Sincronização e contas) para usar isto
Connecting…|Connexion…|Conectando…|Verbindung wird hergestellt…|接続中…|A ligar…
Connected as {email}|Connecté en tant que {email}|Conectado como {email}|Verbunden als {email}|{email} として接続済み|Ligado como {email}
No app approved yet|Aucune application approuvée pour l’instant|Todavía no hay aplicaciones aprobadas|Noch keine App genehmigt|承認済みのアプリはまだありません|Ainda não há aplicações aprovadas
Attach files from your Downloads folder to pages, and allow camera, location and other site permissions|Joindre aux pages des fichiers de votre dossier Téléchargements, et autoriser la caméra, la position et d’autres autorisations de site|Adjuntar a las páginas archivos de tu carpeta Descargas y permitir la cámara, la ubicación y otros permisos de sitio|Dateien aus Ihrem Download-Ordner an Seiten anhängen und Kamera, Standort und andere Website-Berechtigungen erlauben|ダウンロード フォルダーのファイルをページに添付し、カメラ、位置情報などのサイト権限を許可|Anexar a páginas ficheiros da pasta Transferências e permitir a câmara, a localização e outras permissões de sites
The sites you gave permissions to. Cookies, storage and history come in a later version of Nova|Les sites auxquels vous avez donné des autorisations. Les cookies, le stockage et l’historique arriveront dans une version ultérieure de Nova|Los sitios a los que diste permisos. Las cookies, el almacenamiento y el historial llegarán en una versión posterior de Nova|Die Websites, denen Sie Berechtigungen gegeben haben. Cookies, Speicher und Verlauf folgen in einer späteren Nova-Version|権限を与えたサイト。Cookie、ストレージ、履歴は今後の Nova で対応します|Os sites a que deu permissões. Cookies, armazenamento e histórico chegam numa versão posterior do Nova
Show|Afficher|Mostrar|Anzeigen|表示|Mostrar
Or save this as .mcp.json in a project folder (Claude Code, including the Code tab of the Claude desktop app):|Ou enregistrez ceci sous .mcp.json dans un dossier de projet (Claude Code, y compris l’onglet Code de l’application Claude) :|O guarda esto como .mcp.json en una carpeta de proyecto (Claude Code, incluida la pestaña Code de la aplicación Claude):|Oder speichern Sie dies als .mcp.json in einem Projektordner (Claude Code, auch im Code-Tab der Claude-App):|または、プロジェクトフォルダーに .mcp.json として保存します（Claude Code、Claude デスクトップアプリの Code タブを含む）:|Ou guarde isto como .mcp.json numa pasta de projeto (Claude Code, incluindo o separador Code da aplicação Claude):
`.trim().split('\n').map(row => row.split('|'));
  const catalog = new Map(rows.map(row => [row[0], row]));
  for (const [label, key] of [['Privacy','PRIVACY & SECURITY'],['Files & Tools','FILES & TOOLS'],['Account','ACCOUNT']]) {
    catalog.set(label, [label, ...catalog.get(key).slice(1)]);
  }
  const textBindings = new Map();
  const attributeBindings = [];
  let language = 'en';
  const excluded = 'script,style,textarea,input,pre,code,#ai-messages,#sp-browser-lang';
  function capture(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    let node;
    while ((node = walker.nextNode())) {
      const original = node.nodeValue;
      if (catalog.has(original.trim()) && !node.parentElement?.closest(excluded) && !textBindings.has(node)) textBindings.set(node, original);
    }
  }
  capture(document.body);
  document.querySelectorAll('[title],[placeholder],[aria-label]').forEach(element => {
    if (element.closest(excluded) && !element.matches('input,textarea')) return;
    for (const attribute of ['title', 'placeholder', 'aria-label']) {
      const original = element.getAttribute(attribute);
      if (catalog.has(original)) attributeBindings.push({element, attribute, original});
    }
  });
  function t(text, values = {}) {
    const row = catalog.get(text);
    const translated = row?.[languages.indexOf(language)] || text;
    return translated.replace(/\{(\w+)\}/g, (match, key) => values[key] ?? match);
  }
  function apply() {
    document.documentElement.lang = language;
    textBindings.forEach((original, node) => {
      if (!node.isConnected) { textBindings.delete(node); return; }
      node.nodeValue = original.replace(original.trim(), t(original.trim()));
    });
    attributeBindings.forEach(({element, attribute, original}) => element.setAttribute(attribute, t(original)));
    const select = document.getElementById('sp-browser-lang');
    if (select) select.value = language;
  }
  function setLanguage(value, persist = true) {
    const normalized = String(value).toLowerCase().split('-')[0];
    language = languages.includes(normalized) ? normalized : 'en';
    if (persist) localStorage.setItem('novaBrowserLang', language);
    apply();
    window.dispatchEvent(new CustomEvent('nova-language-change', {detail:{language}}));
  }
  window.novaI18n = {languages, t, apply, setLanguage, getLanguage:() => language};
  setLanguage(localStorage.getItem('novaBrowserLang') || 'en', false);
  // Translate labels created by settings renderers, without touching web pages or chat replies.
  new MutationObserver(records => {
    for (const record of records) for (const node of record.addedNodes) {
      if (node.nodeType === Node.ELEMENT_NODE && node.closest('#settings-page')) capture(node);
    }
    apply();
  }).observe(document.getElementById('settings-page'), {subtree:true, childList:true});
})();
