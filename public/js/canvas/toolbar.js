// The tool row above the board: zoom out, slider, zoom in and Fit.
import { ZOOM, fitWidth, zoomAbout } from '../model/view.js';

const centre = ({ width, height }) => ({ x: width / 2, y: height / 2 });

export function wireToolbar(stageApi, container) {
  const slider = document.getElementById('zoom-slider');
  const viewport = () => ({ width: container.clientWidth, height: container.clientHeight });
  const zoomTo = (zoom) => {
    const size = viewport();
    const view = zoomAbout(stageApi.getView(), zoom, centre(size), {
      viewport: size,
      boardHeight: stageApi.boardHeight(),
    });
    stageApi.setView(view);
  };
  const zoomBy = (factor) => zoomTo(stageApi.getView().zoom * factor);
  slider.addEventListener('input', () => zoomTo(Number(slider.value) / 100));
  document.getElementById('zoom-out').addEventListener('click', () => zoomBy(1 / ZOOM.step));
  document.getElementById('zoom-in').addEventListener('click', () => zoomBy(ZOOM.step));
  document.getElementById('zoom-fit').addEventListener('click', () => {
    const view = fitWidth(stageApi.getView(), viewport(), stageApi.boardHeight());
    stageApi.setView(view, { animate: true });
  });
  stageApi.onViewChange((view) => {
    slider.value = String(Math.round(view.zoom * 100));
  });
}
