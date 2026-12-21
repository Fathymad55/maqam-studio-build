package com.fathymad55.ebaatli;

import android.content.Context;

import java.io.File;

/** Android storage: partial files in app-specific storage, finished files in Downloads/Ebaatli. */
public class AndroidStorage implements Receiver.Storage {

    private final Context ctx;

    public AndroidStorage(Context ctx) {
        this.ctx = ctx.getApplicationContext();
    }

    @Override
    public File tempDirFor(String sessionId) {
        File root = ctx.getExternalFilesDir(null);
        if (root == null) root = ctx.getCacheDir();
        return new File(root, "incoming/" + sessionId);
    }

    @Override
    public String save(File temp, String rel) {
        return MediaStoreSaver.save(ctx, temp, rel);
    }
}
