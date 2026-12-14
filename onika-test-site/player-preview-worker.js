self.onmessage = async ({data:{bitmap,time}}) => {
    try {
        const surface = new OffscreenCanvas(160,90);
        const ctx = surface.getContext('2d');
        ctx.fillRect(0,0,160,90);
        const scale = Math.min(160/bitmap.width,90/bitmap.height);
        const width = bitmap.width*scale, height = bitmap.height*scale;
        ctx.drawImage(bitmap,(160-width)/2,(90-height)/2,width,height);
        const blob = await surface.convertToBlob({type:'image/webp',quality:.8});
        self.postMessage({time,blob});
    } catch (_) { self.postMessage({time}); }
    finally { bitmap.close(); }
};
