/* Avis clients affichés sur l'accueil et les fiches produit (rendu : script.js, bloc « customer reviews »).
   RÈGLE : uniquement de VRAIS avis de clients, recopiés tels quels (on peut raccourcir, jamais réécrire), avec leur
   source : avis Google, commentaire public Instagram / Facebook / TikTok, message privé ou WhatsApp (avec l'accord du
   client), ou avis laissé sur le site via « Laisser un avis » (onglet « Avis » du Google Sheet, après vérification).
   Jamais d'avis inventé, ni de note ajoutée à un avis qui n'en a pas.
   Liste vide : la section « Avis clients » n'apparaît nulle part et aucune note n'est déclarée à Google.

   Un avis = une ligne :
     { name: 'Prénom N.', city: 'Casablanca', product: 'rs100-professional', productName: 'RS100 Professional',
       rating: 5, text: 'Le message du client.', date: '2026-11', source: 'google',
       url: 'https://maps.app.goo.gl/…' }

     name         prénom + initiale (ou pseudo public du commentaire)                                    obligatoire
     text         l'avis, mot pour mot                                                                   obligatoire (sauf si img)
     source       'google' | 'site' | 'instagram' | 'facebook' | 'whatsapp' | 'tiktok'                   obligatoire
     rating       note 1 à 5 : SEULEMENT si la source en donne une (Google, avis du site)               facultatif
                  -> étoiles affichées + note moyenne ajoutée aux données structurées de la fiche du modèle
     url          lien public vers l'avis ou le commentaire (https://…)                                 facultatif, recommandé
     city         ville                                                                                  facultatif
     date         'AAAA-MM' ou 'AAAA-MM-JJ'                                                              facultatif
     product      début de l'adresse de la fiche (ex. 'rs100-professional') : l'avis passe en premier sur ces fiches   facultatif
     productName  nom du produit affiché sous l'avis (ex. 'RS100 Professional')                          facultatif
     img          capture d'écran du message (dans assets/reviews/, numéro et photo de profil masqués)   facultatif
*/
window.KOBG_REVIEWS = [];
