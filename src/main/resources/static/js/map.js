import { config } from './config.js';
import { categories, riskNames } from './labels.js';
import { icon, escapeHtml, riskLevel } from './utils.js';
import { PUBLIC_KIND_LABELS } from './mappers.js';

export function createMap({onReportClick,onSelect,onTileError,onTileReady,onMoveEnd,onReportPositionChange}) {
  if(!window.L) throw new Error('지도 구성요소를 불러오지 못했어요. 페이지를 새로고침해 주세요.');
  const L=window.L;
  const {lat:sLat,lng:sLng}=config.school;
  const pilotBounds=L.latLng(sLat,sLng).toBounds(config.school.radius*2);
  const map=L.map('map',{zoomControl:false,minZoom:15,maxZoom:19,scrollWheelZoom:true,maxBounds:pilotBounds.pad(1),maxBoundsViscosity:.8}).setView([sLat,sLng],17);
  const getBounds=()=>{const bounds=map.getBounds();return {west:bounds.getWest(),south:bounds.getSouth(),east:bounds.getEast(),north:bounds.getNorth()};};
  const attribution='&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a> contributors';
  let loaded=0, failed=0, selectionMode=null, selectedMarker=null, originMarker=null, zonesVisible=false;
  const tiles=L.tileLayer(config.basemap.tileUrl,{maxZoom:19,attribution}).addTo(map);
  tiles.on('tileload',()=>{loaded++;onTileReady();});
  tiles.on('tileerror',()=>{failed++;if(loaded===0 && failed>=3)onTileError();});
  const radius=L.circle([config.school.lat,config.school.lng],{radius:config.school.radius,color:'#4a9679',weight:1.5,dashArray:'5 9',fillColor:'#81b196',fillOpacity:.035,interactive:false}).addTo(map);
  const schoolIcon=L.divIcon({className:'school-div-icon',html:`<div class="school-map-symbol">${icon('school')}</div><div class="school-map-label">${escapeHtml(config.school.name)}<span>우리의 목적지</span></div>`,iconSize:[144,68],iconAnchor:[72,34]});
  const school=L.marker([config.school.lat,config.school.lng],{icon:schoolIcon,zIndexOffset:600,title:config.school.name,bubblingMouseEvents:true}).addTo(map);
  school.bindTooltip(escapeHtml(`${config.school.name} · ${config.school.address || ''}`),{direction:'bottom',offset:[0,40]});
  let reportLayer=L.layerGroup().addTo(map), zoneLayer=L.layerGroup(), routeLayer=L.layerGroup().addTo(map);
  const publicLayer=L.layerGroup();let publicVisible=false, publicSources=[];
  let meMarker=null, meAccuracy=null;   // 내 위치 (브라우저 안에서만, 서버로 보내지 않음)
  const markers=new Map();
  map.on('click',event=>{if(selectionMode==='report')map.panTo(event.latlng);else if(selectionMode)onSelect({lat:event.latlng.lat,lng:event.latlng.lng},selectionMode);});
  const reportPosition=()=>{if(selectionMode==='report'){const center=map.getCenter();onReportPositionChange?.({lat:center.lat,lng:center.lng});}};
  map.on('movestart',()=>{if(selectionMode==='report')onReportPositionChange?.(null);});
  map.on('moveend',()=>{reportPosition();if(!selectionMode)onMoveEnd?.(getBounds());});
  map.on('zoomend',()=>document.querySelector('.map-section').classList.toggle('map-zoomed-out',map.getZoom()<15));
  const setSelected=(pos,type='report')=>{
    if(selectedMarker)map.removeLayer(selectedMarker);
    if(!pos){selectedMarker=null;return;}
    selectedMarker=L.marker([pos.lat,pos.lng],{icon:L.divIcon({className:'selected-div-icon',html:`<span class="selected-pin">${icon(type==='route'?'flag':'pin')}</span>`,iconSize:[36,44],iconAnchor:[18,40]}),zIndexOffset:1000}).addTo(map);
  };
  return {
    renderReports(reports,selectedId) {
      reportLayer.clearLayers();zoneLayer.clearLayers();markers.clear();
      reports.forEach(report=>{
        const level=riskLevel(report), category=categories[report.category] || categories.sidewalk;
        const marker=L.marker([report.lat,report.lng],{icon:L.divIcon({className:`report-div-icon ${report.id===selectedId?'is-selected':''}`,html:`<span class="report-map-pin risk-${level}">${icon(report.status==='resolved'?'check':category.icon)}</span>`,iconSize:[38,44],iconAnchor:[19,38]}),title:`${report.title} · ${riskNames[level]}`,alt:report.title,riseOnHover:true,bubblingMouseEvents:true,zIndexOffset:report.id===selectedId?700:0});
        marker.bindTooltip(`${escapeHtml(report.title)} <span class="tooltip-risk">${riskNames[level]}</span>`,{direction:'top',offset:[0,-36]});
        marker.on('click',()=>{if(!selectionMode)onReportClick(report.id);});
        marker.addTo(reportLayer);markers.set(report.id,marker);
        if(report.status!=='resolved')L.circle([report.lat,report.lng],{radius:level==='high'?55:35,color:level==='high'?'#db745b':'#d3a153',weight:1,fillOpacity:.1,interactive:false}).addTo(zoneLayer);
      });
    },
    focusReport(report) { map.flyTo([report.lat,report.lng],18,{duration:.6}); markers.get(report.id)?.openTooltip(); },
    center() { map.flyTo([sLat,sLng],17,{duration:.6}); },
    getBounds,
    select(mode,pos) {selectionMode=mode;document.getElementById('map').classList.toggle('is-selecting',Boolean(mode));setSelected(mode==='report'?null:pos,mode);if(mode==='report'&&pos)map.panTo([pos.lat,pos.lng],{animate:false});reportPosition();},
    selectionPoint: setSelected,
    flyTo(pos) {map.flyTo([pos.lat,pos.lng],17,{duration:.5});},
    zoomIn:()=>map.zoomIn(), zoomOut:()=>map.zoomOut(),
    retryTiles() {loaded=0;failed=0;tiles.redraw();},
    toggleZones() {zonesVisible=!zonesVisible;if(zonesVisible)zoneLayer.addTo(map);else map.removeLayer(zoneLayer);return zonesVisible;},
    // 공공데이터 (#34): 표시 전용. 켜면 출처·기준일을 지도 출처 표기란에 함께 보여준다 (공공누리 출처 표기)
    renderPublicLayers({items,sources}) {
      publicLayer.clearLayers();publicSources=sources.map(s=>escapeHtml(s));
      items.forEach(item=>{
        const label=PUBLIC_KIND_LABELS[item.kind];
        L.marker([item.lat,item.lng],{icon:L.divIcon({className:'public-div-icon',html:`<span class="public-map-pin public-${item.kind}">${icon(item.kind==='cctv'?'camera':'school')}</span>`,iconSize:[26,26],iconAnchor:[13,13]}),title:`${label} · ${item.name}`,keyboard:false})
          .bindTooltip(`<strong>${escapeHtml(label)}</strong><br>${escapeHtml(item.name)}`,{direction:'top',offset:[0,-12]}).addTo(publicLayer);
      });
    },
    togglePublicLayers() {
      publicVisible=!publicVisible;
      if(publicVisible){publicLayer.addTo(map);publicSources.forEach(s=>map.attributionControl.addAttribution(s));}
      else{map.removeLayer(publicLayer);publicSources.forEach(s=>map.attributionControl.removeAttribution(s));}
      return publicVisible;
    },
    showMe(pos,accuracy) {
      const latlng=[pos.lat,pos.lng], radius=Math.min(Number(accuracy)||0,150);
      if(!meMarker){
        meAccuracy=L.circle(latlng,{radius,color:'#2f7bf5',weight:1,fillColor:'#2f7bf5',fillOpacity:.12,interactive:false}).addTo(map);
        meMarker=L.marker(latlng,{icon:L.divIcon({className:'me-div-icon',html:'<span class="me-dot"></span>',iconSize:[20,20],iconAnchor:[10,10]}),zIndexOffset:900,interactive:false,keyboard:false}).addTo(map);
      }else{meMarker.setLatLng(latlng);meAccuracy.setLatLng(latlng).setRadius(radius);}
    },
    canShow(pos) {return map.options.maxBounds.contains([pos.lat,pos.lng]);},   // 지도가 움직일 수 있는 범위 (학교 중심 약 ±1.5km)
    hideMe() {if(meMarker){map.removeLayer(meMarker);map.removeLayer(meAccuracy);}meMarker=null;meAccuracy=null;},
    clearRoutes() {routeLayer.clearLayers();if(originMarker)map.removeLayer(originMarker);originMarker=null;},
    routes(routes,selectedId,origin,{fit=true}={}) {
      routeLayer.clearLayers();
      if(originMarker)map.removeLayer(originMarker);
      const shortest=routes.find(r=>r.id==='shortest'), selected=routes.find(r=>r.id===selectedId);
      if(!shortest || !selected)throw new Error('경로 좌표를 확인할 수 없어요. 다시 조회해 주세요.');
      const same=JSON.stringify(shortest.coordinates)===JSON.stringify(selected.coordinates);
      const visible=selectedId==='shortest'||same?[selected]:[shortest,selected];
      for(const route of visible) {
        if(!Array.isArray(route.coordinates) || route.coordinates.length<2 || !route.coordinates.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)))throw new Error('서버가 반환한 경로 좌표 형식이 올바르지 않아요.');
        L.polyline(route.coordinates,{color:'#fff',weight:route.id===selectedId?10:8,opacity:.95,interactive:false}).addTo(routeLayer);
        L.polyline(route.coordinates,{color:route.color || '#17765b',weight:route.id===selectedId?6:4,opacity:route.id===selectedId?1:.8,dashArray:route.id===selectedId?null:'7 7'}).addTo(routeLayer).bindTooltip(`${escapeHtml(route.name)} 경로`);
      }
      originMarker=L.marker([origin.lat,origin.lng],{icon:L.divIcon({className:'origin-div-icon',html:'<span class="origin-marker">출발</span>',iconSize:[42,32],iconAnchor:[21,16]}),zIndexOffset:700}).addTo(map);
      if(fit)map.fitBounds(L.latLngBounds(visible.flatMap(route=>route.coordinates)),{padding:[80,100],maxZoom:18});
    },
    invalidate:()=>map.invalidateSize(),
    radius,
  };
}
