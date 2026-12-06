package br.com.tweco.mecanico;
import android.content.ContentProvider;import android.content.ContentValues;import android.database.Cursor;import android.database.MatrixCursor;import android.net.Uri;import android.os.ParcelFileDescriptor;import android.provider.OpenableColumns;import java.io.File;import java.io.FileNotFoundException;
public final class AppFiles extends ContentProvider{
 public boolean onCreate(){return true;}
 private File file(Uri uri){String n=uri.getLastPathSegment();if(!"update.apk".equals(n)&&!"photo.jpg".equals(n))throw new SecurityException("Invalid file");return new File(getContext().getCacheDir(),n);}
 public String getType(Uri uri){return file(uri).getName().endsWith(".apk")?"application/vnd.android.package-archive":"image/jpeg";}
 public ParcelFileDescriptor openFile(Uri uri,String mode)throws FileNotFoundException{File f=file(uri);if("update.apk".equals(f.getName())&&!"r".equals(mode))throw new SecurityException("Read only");return ParcelFileDescriptor.open(f,ParcelFileDescriptor.parseMode(mode));}
 public Cursor query(Uri u,String[] p,String s,String[] a,String sort){File f=file(u);String[] columns=p!=null?p:new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE};MatrixCursor c=new MatrixCursor(columns);Object[] row=new Object[columns.length];for(int i=0;i<columns.length;i++)row[i]=OpenableColumns.DISPLAY_NAME.equals(columns[i])?f.getName():OpenableColumns.SIZE.equals(columns[i])?f.length():null;c.addRow(row);return c;}
 public Uri insert(Uri u,ContentValues v){throw new UnsupportedOperationException();}
 public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
 public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
}