// Ordinary catalog elements and existing dynamic blocks; no demo-specific renderer.
export const themes={
  aurum:{color:{bg:'#f7f3eb',fg:'#23211e',muted:'#625c54',primary:'#302b25',primaryFg:'#ffffff',accent:'#86765d'},font:{heading:'Georgia, serif',sans:'system-ui, sans-serif'},fluid:{enabled:true,minViewport:360,maxViewport:1440}},
  nimbus:{color:{bg:'#0b1020',fg:'#f5f7ff',muted:'#b9c6e3',primary:'#c9e8f7',primaryFg:'#0b1020',accent:'#c9e8f7'},font:{heading:'system-ui, sans-serif',sans:'system-ui, sans-serif'}},
  vertice:{color:{bg:'#f5f7f5',fg:'#162d28',muted:'#4a645d',primary:'#194f42',primaryFg:'#ffffff',accent:'#194f42'},font:{heading:'Georgia, serif',sans:'system-ui, sans-serif'}},
}
function document(title,path,create){
  const blocks={}
  const node=(type,props={},children=[])=>{const id=`demo-${Object.keys(blocks).length+1}`;blocks[id]={id,type,props,...(children.length?{children:{children:children.flat()}}:{})};return id}
  const box=(props,...children)=>node('BoxBlock',{layout:'column',widthMode:'fill',gap:20,...props},children)
  const text=(value,props={})=>node('TextElementBlock',{text:value,widthMode:'fill',textStyle:'body',...props})
  const link=(label,href,props={})=>node('ButtonElementBlock',{label,href,buttonVariant:'solid',widthMode:'auto',...props})
  const image=(src,alt,props={})=>node('ImageElementBlock',{src,alt,widthMode:'fill',fit:'cover',aspectRatio:'1.333333',...props})
  const section=(props,...children)=>box({paddingTop:56,paddingBottom:56,paddingLeft:32,paddingRight:32,mobilePaddingTop:32,mobilePaddingBottom:32,mobilePaddingLeft:20,mobilePaddingRight:20,...props},...children)
  const roots=create({node,box,text,link,image,section})
  return {schemaVersion:1,id:`demo-${title}`,title,slug:path,visibility:'public',regions:{main:{id:'main',children:roots.flat()}},blocks,seo:{}}
}
const header=(a,brand,links=[])=>a.section({paddingTop:20,paddingBottom:20},a.box({layout:'row',wrap:'wrap',align:'center',justify:'space-between'},a.text(brand,{fontSize:24,fontWeight:'600',fontFamily:'serif',widthMode:'auto'}),a.box({layout:'row',wrap:'wrap',widthMode:'auto',gap:16},...links.map(([label,href])=>a.link(label,href,{buttonVariant:'link',fontSize:14})))))
const footer=(a,name)=>a.section({paddingTop:24,paddingBottom:24,borderWidth:1,borderColor:'#b5b3ab'},a.text(`${name} · Sitio de demostración. Datos ficticios, sin cobros reales.`,{textStyle:'auxiliary'}),a.link('Contacto','mailto:website-demo@example.test',{buttonVariant:'link'}))

export function aurum({imageRef,ecommerce=false,formId}={}){
  const home=document('Aurum','/',a=>[
    header(a,'AURUM',[[ecommerce?'Colección':'Piezas',ecommerce?'/productos':'/piezas'],['Solicitud de cita','/contacto']]),
    a.section({layout:'grid',columns:2,mobileLayout:'column',tabletLayout:'column',align:'center',gap:40},
      a.box({gap:24},a.text('ESTUDIO DE JOYERÍA · DEMOSTRACIÓN',{textStyle:'auxiliary',letterSpacing:2}),a.text('La forma de lo esencial.',{tag:'h1',textStyle:'heading',fontSize:64,mobileFontSize:42,lineHeight:1.08}),a.text('Un ejercicio editorial sobre luz, materia y detalle. Las piezas y sus fotografías son sintéticas.',{fontSize:18,maxWidth:520}),a.box({layout:'row',wrap:'wrap',gap:12},a.link(ecommerce?'Explorar colección':'Ver las piezas',ecommerce?'/productos':'/piezas'),a.link('Solicitar una cita','/contacto',{buttonVariant:'outline'}))),
      a.image(imageRef,'Fotografía sintética: anillo, collar y aretes ficticios sobre piedra y seda',{aspectRatio:'1.333333',cornerRadius:2})),
    a.section({backgroundColor:'#e9e2d7'},a.text('Un acercamiento a la materia',{tag:'h2',textStyle:'subheading'}),a.text('Oro, textura y proporción. Imágenes generadas para evaluar el diseño; no representan inventario comercial.',{maxWidth:720}),a.image(imageRef,'Detalle sintético de tres piezas de joyería',{aspectRatio:'1.777778'})),footer(a,'Aurum'),
  ])
  const collection=document('Colección',ecommerce?'/productos':'/piezas',a=>[header(a,'AURUM',[['Inicio','/'],['Solicitud de cita','/contacto']]),a.section({},a.text('Colección de laboratorio',{tag:'h1',textStyle:'heading'}),a.text(ecommerce?'Precios y variantes conectados al catálogo de prueba. Sin pagos habilitados.':'Tres estudios de forma. Catálogo visual informativo, sin tienda.',{textStyle:'body'}),ecommerce?a.node('ProductsGridBlock',{columns:'3',limit:12,showPrice:true,showAddToCart:false,detailHref:'/producto'}):a.image(imageRef,'Colección de joyería sintética')),footer(a,'Aurum')])
  const contact=document('Solicitud de cita','/contacto',a=>[header(a,'AURUM',[['Inicio','/'],['Colección',ecommerce?'/productos':'/piezas']]),a.section({},a.text('Hablemos de tu idea.',{tag:'h1',textStyle:'heading'}),a.text('Solicitud de cita de prueba. No confirma disponibilidad ni reserva un horario.'),...(formId?[a.node('ContactFormBlock',{formId,buttonLabel:'Enviar solicitud',successMessage:'Solicitud de prueba recibida.'})]:[a.link('Enviar solicitud por correo','mailto:website-demo@example.test')]))])
  const pages=[home,collection,contact]
  if(ecommerce)pages.push(document('Pieza','/producto',a=>[header(a,'AURUM',[['Colección','/productos'],['Carrito','/carrito']]),a.node('ProductDetailBlock',{backHref:'/productos',cartHref:'/carrito',addLabel:'Agregar al carrito'}),footer(a,'Aurum')]),document('Carrito de laboratorio','/carrito',a=>[header(a,'AURUM',[['Colección','/productos']]),a.section({},a.text('Carrito de prueba',{tag:'h1',textStyle:'heading'}),a.text('Este laboratorio no tiene pagos configurados. No se realizarán cobros.'),a.node('CartPageBlock',{mode:'cart',shopHref:'/productos',checkoutLabel:'Continuar (sin pago configurado)',promoNote:''}))]))
  return pages
}

export function nimbus(){return document('Nimbus Cloud','/',a=>[
  header(a,'NIMBUS',[['Solicitar información','mailto:website-demo@example.test']]),
  a.box({layout:'free',mobileLayout:'free',heightMode:'fixed',height:480,mobileHeight:360,backgroundColor:'#0b1020'},
    a.text('NIMBUS',{decorative:true,fontSize:200,fontWeight:'900',textColor:'#1f2a52',position:'absolute',anchorX:'right',offsetX:24,offsetY:190,widthMode:'percent',widthPercent:70,maxWidth:900,tabletAnchorX:'left',tabletOffsetX:24,tabletWidthPercent:90,tabletFontSize:120,mobileOffsetX:16,mobileOffsetY:185,mobileFontSize:48}),
    a.text('Despliega en segundos, escala sin pensar',{tag:'h1',textStyle:'none',fontSize:64,fontWeight:'800',textColor:'#f5f7ff',lineHeight:1.1,position:'absolute',offsetX:40,offsetY:40,widthMode:'fixed',width:720,layer:5,tabletWidthMode:'percent',tabletWidthPercent:90,tabletOffsetX:24,tabletFontSize:48,mobileFontSize:34,mobileOffsetX:16}),
    a.link('Solicitar información','mailto:website-demo@example.test',{position:'absolute',offsetX:40,offsetY:380,tabletOffsetX:24,mobileOffsetX:16,mobileOffsetY:280})),
  a.section({},a.text('Infraestructura que puedes explicar.',{tag:'h2',textStyle:'subheading'}),a.text('Demostración visual de un servicio ficticio; no constituye una promesa de rendimiento.'),a.box({layout:'grid',columns:3,tabletColumns:2,tabletLayout:'grid',mobileLayout:'column',gap:24},...['Despliegues claros','Escala observable','Costes comprensibles'].map((label,index)=>a.box({borderWidth:1,borderColor:'#445674',paddingTop:24,paddingBottom:24,paddingLeft:24,paddingRight:24},a.text(`0${index+1}`,{textStyle:'auxiliary',textColor:'#b9c6e3'}),a.text(label,{tag:'h3',textStyle:'subheading',fontSize:26}),a.text('Un escenario de prueba que se puede editar y adaptar.',{textColor:'#b9c6e3'}))))),footer(a,'Nimbus')
])}
export function vertice({hidden=false}={}){return document(hidden?'Vértice · ocultamiento':'Vértice','/',a=>[
  header(a,'VÉRTICE',[['Contacto','mailto:website-demo@example.test']]),
  a.section({},a.text('Claridad para decidir.',{tag:'h1',textStyle:'heading',fontSize:64,mobileFontSize:40}),a.text('Servicios de consultoría ilustrativos. Este sitio utiliza cifras y contenido de prueba.',{maxWidth:680}),a.link('Hablar sobre un proyecto','mailto:website-demo@example.test')),
  a.section({paddingTop:16,paddingBottom:16},a.box({layout:'grid',columns:3,mobileLayout:'column',gap:12},...['18 escenarios revisados','3 áreas de trabajo','1 canal de contacto'].map(label=>a.box({paddingTop:12,paddingBottom:12},a.text(label,{fontSize:24,fontWeight:'600'}))))),
  a.section(hidden?{mobileVisibility:'collapsed'}:{},a.text('Servicios',{tag:'h2',textStyle:'subheading'}),a.box({layout:'grid',columns:3,mobileLayout:'column',gap:24},...[['Diagnóstico','Ordenar información y definir las preguntas del proyecto.'],['Procesos','Describir recorridos, responsables y puntos de revisión.'],['Seguimiento','Hacer visibles acuerdos y próximos pasos.']].map(([title,body])=>a.box({paddingTop:24,paddingBottom:24,paddingLeft:24,paddingRight:24,backgroundColor:'#e6eeea'},a.text(title,{tag:'h3',textStyle:'subheading',fontSize:28}),a.text(body))))),footer(a,'Vértice')
])}
export const blogHome=()=>document('Cuaderno de laboratorio','/',a=>[header(a,'CUADERNO'),a.section({},a.text('Notas sobre el diseño editable.',{tag:'h1',textStyle:'heading'}),a.text('Una publicación mínima para verificar el modo Blog. Índice compuesto manualmente; sin listado automático.'),a.link('Una primera nota','/blog/primera-nota',{buttonVariant:'outline'}))])
export const blogPost=()=>document('Una primera nota','/blog/primera-nota',a=>[a.section({},a.text('Una primera nota',{tag:'h1',textStyle:'heading'}),a.text('Este artículo publicado pertenece al laboratorio W3. Sirve para comprobar lectura, publicación y cambio de modo.'))])
